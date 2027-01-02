import type { CommandDefinition } from '@framework/commands';
import type { EventDefinition } from '@framework/events';
import type { InteractionHandlerDefinition, InteractionKind } from '@framework/interactions';
import type { MiddlewareDefinition } from '@framework/middleware';
import type { ModuleCapabilities } from '@framework/modules';

/** Capacidades simuladas con registro de operaciones, para pruebas del gestor. */
export interface CapacidadSimulada {
  readonly capacidades: ModuleCapabilities;
  readonly comandos: string[];
  readonly eventos: string[];
  readonly handlers: string[];
  readonly middleware: MiddlewareDefinition[];
  readonly roles: string[];
}

export function capacidadesSimuladas(): CapacidadSimulada {
  const comandos: string[] = [];
  const eventos: string[] = [];
  const handlers: string[] = [];
  const middleware: MiddlewareDefinition[] = [];
  const roles: string[] = [];
  const capacidades: ModuleCapabilities = {
    registrations: {
      commands: {
        register: (comando: CommandDefinition): void => {
          comandos.push(comando.name);
        },
        unregister: (nombre: string): boolean => comandos.splice(comandos.indexOf(nombre), 1).length > 0,
      },
      events: {
        register: (definicion: EventDefinition): void => {
          eventos.push(definicion.id);
        },
        unregister: (id: string): boolean => eventos.splice(eventos.indexOf(id), 1).length > 0,
      },
      interactions: {
        register: (handler: InteractionHandlerDefinition): void => {
          handlers.push(`${handler.kind}:${handler.customId}`);
        },
        unregister: (kind: InteractionKind, customId: string): boolean => {
          const clave = `${kind}:${customId}`;
          return handlers.splice(handlers.indexOf(clave), 1).length > 0;
        },
      },
      middleware: {
        use: (definicion: MiddlewareDefinition): void => {
          middleware.push(definicion);
        },
      },
    },
    permissions: {
      registerRole: (rol): void => {
        roles.push(rol.id);
      },
    },
    database: undefined,
    cache: undefined,
    discord: { client: null },
    env: {},
    scheduler: undefined,
    metrics: undefined,
    cooldowns: undefined,
    rateLimiter: undefined,
    errors: undefined,
  };
  return { capacidades, comandos, eventos, handlers, middleware, roles };
}
