import { describe, expect, it } from 'vitest';
import {
  commonBotEnvFields,
  createBot,
  object,
  BotStartupError,
  type BotServices,
  type ServiceLifecycle,
} from '@framework/core';

interface OpcionesServicio {
  readonly falla?: boolean;
  readonly salud?: boolean;
}

function servicio(nombre: string, registro: string[], opciones?: OpcionesServicio): ServiceLifecycle {
  return {
    async start(): Promise<void> {
      registro.push(`start:${nombre}`);
      if (opciones?.falla === true) {
        throw new Error(`fallo simulado en ${nombre}`);
      }
    },
    async stop(): Promise<void> {
      registro.push(`stop:${nombre}`);
    },
    async health(): Promise<{ healthy: boolean; detail: string }> {
      return { healthy: opciones?.salud !== false, detail: nombre };
    },
  };
}

const esquema = object({ ...commonBotEnvFields() });

describe('ciclo de vida del bot', () => {
  it('inicia y detiene los servicios en orden y en orden inverso', async () => {
    const registro: string[] = [];
    const bot = createBot(
      {
        id: 'ciclo',
        name: 'Ciclo',
        envSchema: esquema,
        intents: ['Guilds'],
        services: (): BotServices => ({
          base: servicio('base', registro),
          cache: servicio('cache', registro),
        }),
      },
      { envSource: () => ({}) },
    );

    await bot.start();
    expect(bot.state).toBe('started');
    await bot.stop();
    expect(bot.state).toBe('stopped');
    expect(registro).toEqual(['start:base', 'start:cache', 'stop:cache', 'stop:base']);
  });

  it('agrega la salud de los servicios y omite Discord en modo local sin token', async () => {
    const registro: string[] = [];
    const bot = createBot(
      {
        id: 'salud',
        name: 'Salud',
        envSchema: esquema,
        intents: ['Guilds'],
        services: (): BotServices => ({
          sano: servicio('sano', registro),
          degradado: servicio('degradado', registro, { salud: false }),
        }),
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    const salud = await bot.health();
    expect(salud.healthy).toBe(false);
    expect(salud.services['degradado']?.healthy).toBe(false);
    expect(salud.discord.detail).toContain('omitida');
    await bot.stop();
  });

  it('revierte los servicios iniciados cuando uno falla', async () => {
    const registro: string[] = [];
    const bot = createBot(
      {
        id: 'revertir',
        name: 'Revertir',
        envSchema: esquema,
        intents: ['Guilds'],
        services: (): BotServices => ({
          bueno: servicio('bueno', registro),
          malo: servicio('malo', registro, { falla: true }),
        }),
      },
      { envSource: () => ({}) },
    );
    await expect(bot.start()).rejects.toThrow(BotStartupError);
    expect(bot.state).toBe('stopped');
    expect(registro).toEqual(['start:bueno', 'start:malo', 'stop:bueno']);
  });

  it('marca como degradado un servicio sin comprobación de salud', async () => {
    const bot = createBot(
      {
        id: 'sin-salud',
        name: 'Sin Salud',
        envSchema: esquema,
        intents: ['Guilds'],
        services: (): BotServices => ({
          simple: {
            async start(): Promise<void> {},
            async stop(): Promise<void> {},
          },
        }),
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    const salud = await bot.health();
    expect(salud.services['simple']?.detail).toBe('sin comprobación de salud');
    expect(salud.healthy).toBe(true);
    await bot.stop();
  });

  it('arranca en modo local sin token y sin servicios', async () => {
    const bot = createBot(
      { id: 'local', name: 'Local', envSchema: esquema, intents: ['Guilds'] },
      { envSource: () => ({}) },
    );
    await bot.start();
    expect(bot.state).toBe('started');
    expect((await bot.health()).healthy).toBe(true);
    await bot.stop();
    expect(bot.state).toBe('stopped');
  });

  it('exige token en producción', async () => {
    const bot = createBot(
      { id: 'prod', name: 'Prod', envSchema: esquema, intents: ['Guilds'] },
      { envSource: () => ({ NODE_ENV: 'production' }) },
    );
    await expect(bot.start()).rejects.toThrow('DISCORD_TOKEN');
  });

  it('exige token también en desarrollo si discord.required es true', async () => {
    const bot = createBot(
      { id: 'exigido', name: 'Exigido', envSchema: esquema, intents: ['Guilds'], discord: { required: true } },
      { envSource: () => ({}) },
    );
    await expect(bot.start()).rejects.toThrow('DISCORD_TOKEN');
  });

  it('rechaza transiciones inválidas de estado', async () => {
    const bot = createBot(
      { id: 'estados', name: 'Estados', envSchema: esquema, intents: ['Guilds'] },
      { envSource: () => ({}) },
    );
    await expect(bot.stop()).rejects.toThrow('estado');
    await expect(bot.health()).rejects.toThrow('iniciado');
    await bot.start();
    await expect(bot.start()).rejects.toThrow('estado');
    await bot.stop();
    await expect(bot.start()).rejects.toThrow('estado');
  });
});
