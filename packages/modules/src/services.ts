import { errorMessage } from '@framework/shared';
import { ServiceAccessError, ServiceNotFoundError } from './errors';
import type { ModuleContext } from './types';

interface ServicioRegistrado {
  readonly providerId: string;
  readonly factory: (context: ModuleContext<unknown>) => unknown | Promise<unknown>;
  instance: unknown;
  instanciado: boolean;
}

/** Políticas del registro que el gestor de módulos inyecta (aislamiento por bot). */
export interface ServiceRegistryHooks {
  /** Contexto del módulo proveedor del servicio (para instanciarlo). */
  contextFor(providerId: string): unknown;
  /** Comprueba que el consumidor declaró la dependencia del proveedor. */
  isAuthorized(consumerId: string, providerId: string): boolean;
}

/**
 * Registro de servicios por bot: los módulos proporcionan servicios tipados
 * que otros módulos consumen declarando la dependencia del proveedor. La
 * instanciación es diferida y única; el acceso sin dependencia declarada se
 * rechaza (y registra) en lugar de exponer indiscriminadamente.
 */
export class ServiceRegistry {
  private readonly servicios = new Map<string, ServicioRegistrado>();
  private hooks: ServiceRegistryHooks | undefined;

  /** El gestor inyecta las políticas al instalar (contextos y autorización). */
  configurar(hooks: ServiceRegistryHooks): void {
    this.hooks = hooks;
  }

  /** Registra un servicio; lanza si el id ya está en uso en este bot. */
  provide<T>(serviceId: string, providerId: string, factory: (context: ModuleContext<unknown>) => T | Promise<T>): void {
    if (this.servicios.has(serviceId)) {
      throw new ServiceAccessError(`Ya existe un servicio registrado con el id '${serviceId}'.`);
    }
    this.servicios.set(serviceId, { providerId, factory: factory as (context: ModuleContext<unknown>) => unknown, instance: undefined, instanciado: false });
  }

  /** Resuelve un servicio a nombre de un módulo consumidor. */
  async resolve<T>(serviceId: string, consumerId: string): Promise<T> {
    const servicio = this.servicios.get(serviceId);
    if (servicio === undefined) {
      throw new ServiceNotFoundError(
        `El servicio '${serviceId}' solicitado por '${consumerId}' no está registrado en este bot.`,
      );
    }
    if (servicio.providerId !== consumerId) {
      const hooks = this.requerirHooks();
      if (!hooks.isAuthorized(consumerId, servicio.providerId)) {
        throw new ServiceAccessError(
          `El módulo '${consumerId}' no declaró la dependencia de '${servicio.providerId}' ` +
            `(proveedor del servicio '${serviceId}'); declárala en 'dependencies' para consumirlo.`,
        );
      }
    }
    if (!servicio.instanciado) {
      const hooks = this.requerirHooks();
      const contextoProveedor = hooks.contextFor(servicio.providerId);
      try {
        servicio.instance = await servicio.factory(contextoProveedor as ModuleContext<unknown>);
        servicio.instanciado = true;
      } catch (error) {
        throw new ServiceNotFoundError(
          `No se pudo instanciar el servicio '${serviceId}' de '${servicio.providerId}': ${errorMessage(error)}`,
        );
      }
    }
    return servicio.instance as T;
  }

  /** Retira los servicios de un módulo (limpieza controlada). */
  removeByProvider(providerId: string): number {
    let retirados = 0;
    for (const [id, servicio] of this.servicios) {
      if (servicio.providerId === providerId) {
        this.servicios.delete(id);
        retirados += 1;
      }
    }
    return retirados;
  }

  get size(): number {
    return this.servicios.size;
  }

  private requerirHooks(): ServiceRegistryHooks {
    if (this.hooks === undefined) {
      throw new ServiceNotFoundError('El registro de servicios aún no está configurado por el gestor de módulos.');
    }
    return this.hooks;
  }
}
