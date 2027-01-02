import type { Logger } from '@framework/logger';
import { ModuleDependencyError, ModuleRegistrationError } from './errors';
import { ServiceRegistry } from './services';
import { vistaErrores, vistaLimites, vistaMetricas, vistaTareas } from './views';
import type {
  ModuleCapabilities,
  ModuleContext,
  ModuleDefinition,
  ModuleRegistrations,
  ModuleState,
} from './types';

/** Huella de lo que un módulo registró, para su limpieza controlada. */
export interface Huella {
  readonly comandos: string[];
  readonly eventos: string[];
  readonly handlers: { kind: import('./types').InteractionKind; customId: string }[];
  estado: ModuleState;
}

/**
 * Almacén de contextos por módulo (aislado por bot y por instancia). Construye
 * el contexto controlado con envolturas de registro que registran la huella,
 * de modo que la limpieza pueda retirar exactamente lo aportado.
 */
export class ContextStore {
  private readonly contextos = new Map<string, ModuleContext<unknown>>();

  constructor(private readonly registros: ServiceRegistry) {}

  de(moduleId: string): ModuleContext<unknown> | undefined {
    return this.contextos.get(moduleId);
  }

  eliminar(moduleId: string): void {
    this.contextos.delete(moduleId);
  }

  /** Construye (y memoriza) el contexto del módulo con capacidades y huella. */
  crear(
    definicion: ModuleDefinition<never>,
    config: unknown,
    capacidades: ModuleCapabilities,
    huella: Huella,
    base: { readonly logger: Logger; readonly botId: string; readonly mode: 'development' | 'production' },
  ): ModuleContext<never> {
    const contexto = {
      moduleId: definicion.id,
      botId: base.botId,
      mode: base.mode,
      logger: base.logger.child(`module:${definicion.id}`),
      config,
      registrations: this.registrosRegistrando(capacidades, huella),
      permissions: this.vistaPermisos(definicion.id, capacidades),
      services: {
        provide: <T>(serviceId: string, factory: (ctx: ModuleContext<unknown>) => T | Promise<T>): void => {
          this.registros.provide(serviceId, definicion.id, factory);
        },
        resolve: <T>(serviceId: string): Promise<T> => this.registros.resolve<T>(serviceId, definicion.id),
      },
      database: capacidades.database,
      cache: capacidades.cache,
      discord: capacidades.discord,
      env: capacidades.env,
      tasks: vistaTareas(capacidades.scheduler, definicion.id),
      metrics: vistaMetricas(capacidades.metrics, definicion.id),
      limits: vistaLimites(capacidades.cooldowns, capacidades.rateLimiter, definicion.id),
      errors: vistaErrores(capacidades.errors, definicion.id),
    } as ModuleContext<never>;
    this.contextos.set(definicion.id, contexto as ModuleContext<unknown>);
    return contexto;
  }

  private vistaPermisos(moduleId: string, capacidades: ModuleCapabilities) {
    if (capacidades.permissions !== undefined) {
      return capacidades.permissions;
    }
    return {
      registerRole: (): never => {
        throw new ModuleDependencyError(
          `El módulo '${moduleId}' intentó registrar roles pero el bot no configuró 'permissions' en su definición.`,
        );
      },
    };
  }

  /** Envolturas de registro que registran la huella del módulo para la limpieza. */
  private registrosRegistrando(capacidades: ModuleCapabilities, huella: Huella): ModuleRegistrations {
    if (capacidades.registrations === undefined) {
      throw new ModuleRegistrationError('Capacidades sin registros de funcionalidades.');
    }
    return {
      commands: {
        register: (comando): void => {
          capacidades.registrations.commands.register(comando);
          huella.comandos.push(comando.name);
        },
        unregister: (nombre): boolean => capacidades.registrations.commands.unregister(nombre),
      },
      events: {
        register: (definicionEvento): void => {
          capacidades.registrations.events.register(definicionEvento);
          huella.eventos.push(definicionEvento.id);
        },
        unregister: (id): boolean => capacidades.registrations.events.unregister(id),
      },
      interactions: {
        register: (handler): void => {
          capacidades.registrations.interactions.register(handler);
          huella.handlers.push({ kind: handler.kind, customId: handler.customId });
        },
        unregister: (kind, customId): boolean => capacidades.registrations.interactions.unregister(kind, customId),
      },
      middleware: capacidades.registrations.middleware,
    };
  }
}
