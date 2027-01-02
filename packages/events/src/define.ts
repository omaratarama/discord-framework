import { EventRegistrationError } from './errors';
import type { EventDefinition, EventName } from './types';

const PATRON_ID = /^[a-z0-9][a-z0-9-]*$/;

/** Define un listener de evento de Discord con validación estructural. */
export function defineEvent<N extends EventName>(definition: EventDefinition<N>): EventDefinition<N> {
  if (!PATRON_ID.test(definition.id)) {
    throw new EventRegistrationError(
      `El id del listener ('${definition.id}') debe ser un slug en minúsculas (letras, números y guiones).`,
    );
  }
  if (definition.name.trim() === '') {
    throw new EventRegistrationError(`El listener '${definition.id}' debe declarar un evento de discord.js.`);
  }
  if (typeof definition.execute !== 'function') {
    throw new EventRegistrationError(`El listener '${definition.id}' debe declarar una función 'execute'.`);
  }
  return definition;
}
