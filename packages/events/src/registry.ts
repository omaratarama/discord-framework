import { EventRegistrationError } from './errors';
import type { EventDefinition } from './types';

/**
 * Registro de listeners de eventos de un bot. Instancia por bot: no comparte
 * estado con otros registros. La deduplicación se hace por `id` del listener.
 */
export class EventRegistry {
  private readonly definiciones = new Map<string, EventDefinition>();

  /** Registra un listener; lanza si su `id` ya existe en el registro. */
  register(definition: EventDefinition): this {
    if (this.definiciones.has(definition.id)) {
      throw new EventRegistrationError(`Ya existe un listener registrado con el id '${definition.id}'.`);
    }
    this.definiciones.set(definition.id, definition);
    return this;
  }

  registerAll(definitions: readonly EventDefinition[]): this {
    for (const definition of definitions) {
      this.register(definition);
    }
    return this;
  }

  get(id: string): EventDefinition | undefined {
    return this.definiciones.get(id);
  }

  /** Retira un listener del registro (limpieza de módulos); devuelve si existía. */
  unregister(id: string): boolean {
    return this.definiciones.delete(id);
  }

  has(id: string): boolean {
    return this.definiciones.has(id);
  }

  get size(): number {
    return this.definiciones.size;
  }

  list(): EventDefinition[] {
    return [...this.definiciones.values()];
  }
}

/** Crea un registro de eventos independiente para un bot. */
export function createEventRegistry(): EventRegistry {
  return new EventRegistry();
}
