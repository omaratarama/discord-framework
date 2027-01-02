import type { MiddlewareDefinition, MiddlewareContext } from './types';

const PATRON_ID = /^[a-z0-9][a-z0-9-]*$/;

/** Define un middleware con validación estructural. */
export function defineMiddleware<C extends MiddlewareContext>(
  definition: MiddlewareDefinition<C>,
): MiddlewareDefinition<C> {
  if (!PATRON_ID.test(definition.id)) {
    throw new Error(
      `El id del middleware ('${definition.id}') debe ser un slug en minúsculas (letras, números y guiones).`,
    );
  }
  if (typeof definition.execute !== 'function') {
    throw new Error(`El middleware '${definition.id}' debe declarar una función 'execute'.`);
  }
  if (definition.priority !== undefined && !Number.isInteger(definition.priority)) {
    throw new Error(`La prioridad del middleware '${definition.id}' debe ser un número entero.`);
  }
  return definition;
}
