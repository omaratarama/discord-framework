import { oneOf, secret, string, url, type FieldSpec, type ObjectFields } from '@framework/validation';
import type { LogLevel } from '@framework/logger';

export type NodeEnv = 'development' | 'production' | 'test';

/** Forma tipada del entorno común tras la validación. */
export interface CommonBotEnv {
  readonly DISCORD_TOKEN: string | undefined;
  readonly DATABASE_URL: string | undefined;
  readonly DATABASE_SCHEMA: string | undefined;
  readonly REDIS_URL: string | undefined;
  readonly LOG_LEVEL: LogLevel;
  readonly NODE_ENV: NodeEnv;
}

/** Campos comunes de variables de entorno para cualquier bot del framework. */
export type CommonBotEnvFields = {
  readonly DISCORD_TOKEN: FieldSpec<string, 'optional'>;
  readonly DATABASE_URL: FieldSpec<string, 'optional'>;
  readonly DATABASE_SCHEMA: FieldSpec<string, 'optional'>;
  readonly REDIS_URL: FieldSpec<string, 'optional'>;
  readonly LOG_LEVEL: FieldSpec<LogLevel, 'defaulted'>;
  readonly NODE_ENV: FieldSpec<NodeEnv, 'defaulted'>;
};

/**
 * Restricción de esquema de entorno de un bot: los campos comunes
 * (más los campos propios que cada aplicación añada por extensión).
 */
export type BotEnvFields = ObjectFields & CommonBotEnvFields;

/**
 * Campos comunes del entorno de un bot. Cada aplicación puede añadir los
 * suyos extendiendo el objeto: `object({ ...commonBotEnvFields(), MI_VAR: string() })`.
 */
export function commonBotEnvFields(): CommonBotEnvFields {
  return {
    DISCORD_TOKEN: secret({ optional: true }),
    DATABASE_URL: url({ optional: true, secret: true }),
    DATABASE_SCHEMA: string({ optional: true }),
    REDIS_URL: url({ optional: true, secret: true }),
    LOG_LEVEL: oneOf(['debug', 'info', 'warn', 'error'], { default: 'info' }),
    NODE_ENV: oneOf(['development', 'production', 'test'], { default: 'development' }),
  };
}
