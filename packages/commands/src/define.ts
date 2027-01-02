import { validarCooldownPolicy, validarRateLimitPolicy } from '@framework/limits';
import { CommandRegistrationError } from './errors';
import type { CommandDefinition } from './types';

const PATRON_NOMBRE = /^[a-z0-9][a-z0-9-]*$/;
const PATRON_SUBCOMANDO = /^[a-z0-9][a-z0-9-]*$/;

/** Define un comando slash con validación estructural. */
export function defineCommand(definition: CommandDefinition): CommandDefinition {
  const { name, data, execute, subcommands, subcommandGroups } = definition;

  if (!PATRON_NOMBRE.test(name)) {
    throw new CommandRegistrationError(
      `El nombre del comando '${name}' debe ser un slug en minúsculas (letras, números y guiones).`,
    );
  }
  if (data.name !== name) {
    throw new CommandRegistrationError(
      `El nombre del comando ('${name}') no coincide con el del SlashCommandBuilder ('${data.name}').`,
    );
  }
  if ((data.description ?? '').trim() === '') {
    throw new CommandRegistrationError(`El comando '${name}' debe declarar una descripción.`);
  }

  const tieneExecute = execute !== undefined;
  const tieneSubcomandos = subcommands !== undefined || subcommandGroups !== undefined;
  if (tieneExecute && tieneSubcomandos) {
    throw new CommandRegistrationError(
      `El comando '${name}' declara 'execute' y también subcomandos: usa solo un modo de ejecución.`,
    );
  }
  if (!tieneExecute && !tieneSubcomandos) {
    throw new CommandRegistrationError(
      `El comando '${name}' debe declarar 'execute' o al menos un subcomando.`,
    );
  }
  for (const sub of Object.keys(subcommands ?? {})) {
    if (!PATRON_SUBCOMANDO.test(sub)) {
      throw new CommandRegistrationError(`El subcomando '${sub}' debe ser un slug en minúsculas.`);
    }
  }
  for (const [grupo, subs] of Object.entries(subcommandGroups ?? {})) {
    if (!PATRON_SUBCOMANDO.test(grupo)) {
      throw new CommandRegistrationError(`El grupo '${grupo}' debe ser un slug en minúsculas.`);
    }
    if (Object.keys(subs).length === 0) {
      throw new CommandRegistrationError(`El grupo '${grupo}' debe declarar al menos un subcomando.`);
    }
  }
  try {
    if (definition.cooldown !== undefined) {
      validarCooldownPolicy(definition.cooldown);
    }
    if (definition.rateLimit !== undefined) {
      validarRateLimitPolicy(definition.rateLimit);
    }
  } catch (error) {
    throw new CommandRegistrationError(`El comando '${name}' declara políticas de límites inválidas: ${error instanceof Error ? error.message : String(error)}`);
  }
  return definition;
}
