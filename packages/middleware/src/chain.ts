import { MiddlewareDefinitionError } from './errors';
import type { MiddlewareDefinition, MiddlewareContext } from './types';

/**
 * Cadena de ejecución de middleware para un contexto concreto. Instancia por
 * bot (o por flujo de integración): no comparte estado entre cadenas.
 *
 * - Los middleware se ejecutan por prioridad descendente (mayor = más externa,
 *   se ejecuta antes) y, a igual prioridad, en orden de registro.
 * - Cada middleware decide si continúa llamando a `next()`; no llamarlo
 *   interrumpe la cadena y el handler no se ejecuta.
 * - Los errores del handler o de middleware posteriores ascienden sin
 *   ocultarse: la cadena no los traga.
 */
export class MiddlewareChain<C extends MiddlewareContext> {
  private readonly entradas: readonly MiddlewareDefinition<C>[] = [];

  /** Registra un middleware; lanza si su id ya existe en la cadena. */
  use(definition: MiddlewareDefinition<C>): this {
    if (this.entradas.some((existente) => existente.id === definition.id)) {
      throw new MiddlewareDefinitionError(`Ya existe un middleware con el id '${definition.id}' en la cadena.`);
    }
    (this.entradas as MiddlewareDefinition<C>[]).push(definition);
    return this;
  }

  get size(): number {
    return this.entradas.length;
  }

  private capasOrdenadas(): readonly MiddlewareDefinition<C>[] {
    const conOrden = this.entradas.map((definition, orden) => ({ definition, orden }));
    return [...conOrden]
      .sort((a, b) => (b.definition.priority ?? 0) - (a.definition.priority ?? 0) || a.orden - b.orden)
      .map((con) => con.definition);
  }

  /**
   * Ejecuta la cadena alrededor del handler. Devuelve `true` si el handler se
   * ejecutó (todos los middleware continuaron) y `false` si se interrumpió.
   */
  async run(context: C, handler: () => Promise<void>): Promise<boolean> {
    const capas = this.capasOrdenadas();
    let ejecutado = false;
    const ejecutarCapa = async (indice: number): Promise<void> => {
      if (indice === capas.length) {
        // El handler se marca como ejecutado antes de invocarlo: si lanza, la
        // cadena refleja que llegó a ejecutarse (el error asciende igualmente).
        ejecutado = true;
        await handler();
        return;
      }
      const capa = capas[indice];
      if (capa === undefined) {
        throw new Error('Índice de middleware inalcanzable.');
      }
      await capa.execute(context, () => ejecutarCapa(indice + 1));
    };
    await ejecutarCapa(0);
    return ejecutado;
  }
}

/** Crea una cadena de middleware aislada para un contexto concreto. */
export function createMiddlewareChain<C extends MiddlewareContext>(): MiddlewareChain<C> {
  return new MiddlewareChain<C>();
}
