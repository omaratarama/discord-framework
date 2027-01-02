import type { Client, ClientEvents } from 'discord.js';
import { errorMessage } from '@framework/shared';
import type { Logger } from '@framework/logger';
import { EventRegistry } from './registry';
import type { EventContext, EventDefinition } from './types';

/** Observación del resultado de un listener (métricas y gestión de errores). */
export interface EventObservation {
  readonly id: string;
  readonly name: string;
  readonly result: 'ok' | 'error';
  readonly durationMs: number;
  readonly error?: unknown;
}

export interface EventManagerOptions {
  /** Registro propio si se reutiliza uno externo; por defecto se crea uno. */
  readonly registry?: EventRegistry;
  readonly logger: Logger;
  readonly botId: string;
  /** Observador de ejecuciones de listeners. */
  readonly onResult?: (observacion: EventObservation) => void;
}

interface EntradaRegistrada {
  readonly definition: EventDefinition;
  /** Listener adjunto al cliente; se guarda para poder desregistrarlo. */
  wrapped: ((...args: unknown[]) => void) | undefined;
}

/**
 * Gestiona los listeners de eventos de un bot sobre su cliente de Discord:
 * registro deduplicado, adjuntado/desadjuntado controlado y errores aislados
 * (un listener que falla no afecta a los demás ni al proceso).
 */
export class EventManager {
  private readonly registro: EventRegistry;
  private readonly entradas = new Map<string, EntradaRegistrada>();

  constructor(private readonly options: EventManagerOptions) {
    this.registro = options.registry ?? new EventRegistry();
  }

  register(definition: EventDefinition): this {
    this.registro.register(definition);
    this.entradas.set(definition.id, { definition, wrapped: undefined });
    return this;
  }

  registerAll(definitions: readonly EventDefinition[]): this {
    for (const definition of definitions) {
      this.register(definition);
    }
    return this;
  }

  get size(): number {
    return this.entradas.size;
  }

  /** Adjunta todos los listeners registrados al cliente del bot. */
  attach(client: Client): void {
    const contexto: EventContext = { client, logger: this.options.logger, botId: this.options.botId };
    for (const entrada of this.entradas.values()) {
      const wrapped = this.envolver(entrada.definition, contexto);
      if (entrada.definition.once === true) {
        client.once(entrada.definition.name, wrapped);
      } else {
        client.on(entrada.definition.name, wrapped);
      }
      entrada.wrapped = wrapped;
    }
  }

  /** Desadjunta los listeners del cliente (desregistro controlado). */
  detach(client: Client): void {
    for (const entrada of this.entradas.values()) {
      if (entrada.wrapped !== undefined) {
        client.off(entrada.definition.name, entrada.wrapped);
        entrada.wrapped = undefined;
      }
    }
  }

  /** Retira por completo un listener (registro y adjunto); devuelve si existía. */
  unregister(id: string, client?: Client): boolean {
    const entrada = this.entradas.get(id);
    if (entrada === undefined) {
      return false;
    }
    if (client !== undefined && entrada.wrapped !== undefined) {
      client.off(entrada.definition.name, entrada.wrapped);
    }
    this.entradas.delete(id);
    return this.registro.unregister(id);
  }

  /** Invoca un listener de forma aislada; usado por las pruebas. */
  async invoke(definition: EventDefinition, args: readonly unknown[], client: Client): Promise<void> {
    const contexto: EventContext = { client, logger: this.options.logger, botId: this.options.botId };
    const inicio = Date.now();
    try {
      // Único punto de adaptación hacia discord.js: los argumentos llegan como
      // unknown[] desde EventEmitter y se restituyen al tipo del evento.
      await definition.execute(args as unknown as ClientEvents[keyof ClientEvents], contexto);
      this.notificar(definition, 'ok', inicio);
    } catch (error) {
      contexto.logger.error(
        `Error en el listener '${definition.id}' del evento '${definition.name}': ${errorMessage(error)}`,
      );
      this.notificar(definition, 'error', inicio, error);
    }
  }

  private notificar(definition: EventDefinition, result: 'ok' | 'error', inicio: number, error?: unknown): void {
    // El observador queda protegido: un hook que reviente no convierte el
    // fallo del listener en una promesa rechazada no manejada del proceso.
    try {
      this.options.onResult?.({
        id: definition.id,
        name: definition.name,
        result,
        durationMs: Date.now() - inicio,
        ...(error !== undefined ? { error } : {}),
      });
    } catch (errorInterno) {
      this.options.logger.warn(
        `El observador de eventos falló para '${definition.id}': ${errorMessage(errorInterno)}`,
      );
    }
  }

  private envolver(definition: EventDefinition, contexto: EventContext): (...args: unknown[]) => void {
    return (...args: unknown[]): void => {
      void this.invoke(definition, args, contexto.client);
    };
  }
}

/** Crea un gestor de eventos para un bot (con registro propio incluido). */
export function createEventManager(options: EventManagerOptions): EventManager {
  return new EventManager(options);
}
