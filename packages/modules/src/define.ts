import { ModuleRegistrationError } from './errors';
import type { ModuleDefinition } from './types';

const PATRON_ID = /^[a-z0-9][a-z0-9-]*$/;
const PATRON_VERSION = /^\d+\.\d+\.\d+$/;

/** Define un módulo con validación estructural completa. */
export function defineModule<C>(definition: ModuleDefinition<C>): ModuleDefinition<C> {
  if (!PATRON_ID.test(definition.id)) {
    throw new ModuleRegistrationError(
      `El id del módulo ('${definition.id}') debe ser un slug en minúsculas (letras, números y guiones).`,
    );
  }
  if (!PATRON_VERSION.test(definition.version)) {
    throw new ModuleRegistrationError(
      `La versión del módulo '${definition.id}' debe tener el formato x.y.z (recibida: '${definition.version}').`,
    );
  }
  for (const dependencia of definition.dependencies ?? []) {
    if (!PATRON_ID.test(dependencia.id)) {
      throw new ModuleRegistrationError(
        `La dependencia '${dependencia.id}' del módulo '${definition.id}' debe ser un slug en minúsculas.`,
      );
    }
    if (dependencia.id === definition.id) {
      throw new ModuleRegistrationError(`El módulo '${definition.id}' no puede depender de sí mismo.`);
    }
    if (dependencia.version !== undefined && dependencia.version.trim() === '') {
      throw new ModuleRegistrationError(
        `La dependencia '${dependencia.id}' de '${definition.id}' declara un rango vacío.`,
      );
    }
  }
  if (definition.defaultConfig !== undefined && definition.configSchema === undefined) {
    throw new ModuleRegistrationError(
      `El módulo '${definition.id}' declara 'defaultConfig' sin 'configSchema': añade el esquema de validación.`,
    );
  }
  for (const fase of ['setup', 'start', 'stop'] as const) {
    if (definition[fase] !== undefined && typeof definition[fase] !== 'function') {
      throw new ModuleRegistrationError(`La fase '${fase}' del módulo '${definition.id}' debe ser una función.`);
    }
  }
  return definition;
}
