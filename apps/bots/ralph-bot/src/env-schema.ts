import { commonBotEnvFields, object, string } from '@framework/core';

/** Esquema de variables de entorno de Ralph. */
export const envSchema = object({
  ...commonBotEnvFields(),
  /** Servidor de desarrollo: comandos slash de servidor (propagación inmediata). */
  RALPH_DEV_GUILD_ID: string({ optional: true }),
  /** 'false' desactiva la sincronización automática de comandos al arrancar. */
  RALPH_SYNC_COMMANDS: string({ optional: true }),
});
