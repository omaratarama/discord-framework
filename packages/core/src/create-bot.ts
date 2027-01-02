import { createLogger } from '@framework/logger';
import { validateOrThrow, type InferOutput } from '@framework/validation';
import { BotApplication } from './bot-application';
import type { BotDefinition, BotInstance } from './definition';
import type { BotEnvFields, CommonBotEnv } from './env/common-bot-env';

export interface CreateBotOptions {
  /** Origen de variables para la validación; por defecto `process.env`. */
  readonly envSource?: () => Readonly<Record<string, string | undefined>>;
}

const origenPredeterminado = (): Record<string, string | undefined> => process.env;

/**
 * Crea la instancia de un bot validando su configuración de entorno.
 * Lanza `ConfigValidationError` si alguna variable está mal definida.
 */
export function createBot<S extends BotEnvFields>(
  definition: BotDefinition<S>,
  options: CreateBotOptions = {},
): BotInstance<InferOutput<S>> {
  validarDefinicion(definition);
  const envSource = options.envSource ?? origenPredeterminado;
  const env = validateOrThrow(definition.envSchema, envSource(), `bot '${definition.id}'`) as InferOutput<S> &
    CommonBotEnv;
  const level = definition.logging?.level ?? env.LOG_LEVEL;
  const logger = createLogger({ level, format: definition.logging?.format, scope: definition.id });
  return new BotApplication({
    id: definition.id,
    name: definition.name,
    intents: definition.intents,
    requiresTokenAlways: definition.discord?.required === true,
    services: definition.services,
    features: (context) => ({
      commands: definition.commands,
      events: definition.events,
      interactionHandlers: definition.interactionHandlers,
      commandSync: definition.commandSync,
      ...(definition.permissions !== undefined ? { permissions: definition.permissions(context) } : {}),
      ...(definition.middleware !== undefined ? { middleware: definition.middleware } : {}),
    }),
    modules: definition.modules,
    tasks: definition.tasks,
    schedulerConfig: definition.scheduler,
    limitsConfig: definition.limits,
    errorHandlers: definition.errorHandlers,
    env,
    logger,
  });
}

/** Registra una definición conservando su inferencia de tipos completa. */
export function defineBot<S extends BotEnvFields>(definition: BotDefinition<S>): BotDefinition<S> {
  return definition;
}

function validarDefinicion<S extends BotEnvFields>(definition: BotDefinition<S>): void {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(definition.id)) {
    throw new Error(
      `El identificador del bot ('${definition.id}') debe ser un slug en minúsculas (letras, números y guiones).`,
    );
  }
  if (definition.name.trim() === '') {
    throw new Error('El nombre del bot no puede estar vacío.');
  }
  if (definition.intents.length === 0) {
    throw new Error('La definición del bot debe declarar al menos un intent de Discord.');
  }
}
