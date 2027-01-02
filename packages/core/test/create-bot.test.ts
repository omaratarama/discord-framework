import { describe, expect, it } from 'vitest';
import { commonBotEnvFields, createBot, ConfigValidationError, object } from '@framework/core';

const esquema = object({ ...commonBotEnvFields() });
const base = {
  id: 'prueba',
  name: 'Prueba',
  envSchema: esquema,
  intents: ['Guilds'] as const,
};

describe('createBot', () => {
  it('aplica los valores por defecto del entorno común', () => {
    const bot = createBot(base, { envSource: () => ({}) });
    expect(bot.env.LOG_LEVEL).toBe('info');
    expect(bot.env.NODE_ENV).toBe('development');
    expect(bot.mode).toBe('development');
    expect(bot.state).toBe('created');
    expect(bot.env.DISCORD_TOKEN).toBeUndefined();
    expect(bot.logger.scope).toBe('prueba');
    expect(bot.logger.level).toBe('info');
  });

  it('detecta el modo producción desde NODE_ENV', () => {
    const bot = createBot(base, { envSource: () => ({ NODE_ENV: 'production' }) });
    expect(bot.mode).toBe('production');
  });

  it('prioriza el nivel de registro de la definición sobre el del entorno', () => {
    const bot = createBot(
      { ...base, logging: { level: 'error' } },
      { envSource: () => ({ LOG_LEVEL: 'debug' }) },
    );
    expect(bot.logger.level).toBe('error');
  });

  it('falla con ConfigValidationError listando la variable incorrecta', () => {
    const lanzar = (): void => {
      createBot(base, { envSource: () => ({ NODE_ENV: 'prod' }) });
    };
    expect(lanzar).toThrow(ConfigValidationError);
    try {
      lanzar();
    } catch (error) {
      const mensaje = (error as ConfigValidationError).message;
      expect(mensaje).toContain('NODE_ENV');
      expect(mensaje).toContain('development');
      expect(mensaje).toContain('prod');
    }
  });

  it('enmascara secretos en los mensajes de error', () => {
    const lanzar = (): void => {
      createBot(base, {
        envSource: () => ({ DISCORD_TOKEN: 'TOKEN-SUPER-SECRETO', DATABASE_URL: 'no-es-url' }),
      });
    };
    expect(lanzar).toThrow(ConfigValidationError);
    try {
      lanzar();
    } catch (error) {
      const mensaje = (error as ConfigValidationError).message;
      expect(mensaje).toContain('valor oculto por ser secreto');
      expect(mensaje).not.toContain('no-es-url');
      expect(mensaje).not.toContain('TOKEN-SUPER-SECRETO');
    }
  });

  it('valida el identificador, el nombre y los intents de la definición', () => {
    expect(() => createBot({ ...base, id: 'Mal_ID' }, { envSource: () => ({}) })).toThrow('identificador');
    expect(() => createBot({ ...base, name: '   ' }, { envSource: () => ({}) })).toThrow('nombre');
    expect(() => createBot({ ...base, intents: [] }, { envSource: () => ({}) })).toThrow('intent');
  });
});
