import { describe, expect, it, vi } from 'vitest';
import { SlashCommandBuilder } from 'discord.js';
import {
  CommandRegistrationError,
  createCommandDispatcher,
  createCommandRegistry,
  defineCommand,
  type DispatchObservation,
} from '@framework/commands';
import {
  createCooldownManager,
  createMemoryLimitsStorage,
  createRateLimiter,
} from '@framework/limits';
import { createLogger, type Logger } from '@framework/logger';
import { fakeChatInput } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const builder = (name: string): SlashCommandBuilder =>
  new SlashCommandBuilder().setName(name).setDescription('Comando de prueba');

function limitadores(namespace: string) {
  const storage = createMemoryLimitsStorage({ namespace });
  return {
    limits: {
      cooldowns: createCooldownManager({ storage, logger }),
      rateLimiter: createRateLimiter({ storage, logger }),
    },
  };
}

describe('defineCommand con políticas de límites', () => {
  it('valida las políticas declaradas', () => {
    expect(() =>
      defineCommand({
        name: 'malo',
        data: builder('malo'),
        execute: () => undefined,
        cooldown: { duration: 0 },
      }),
    ).toThrow(CommandRegistrationError);
    expect(() =>
      defineCommand({
        name: 'malo',
        data: builder('malo'),
        execute: () => undefined,
        rateLimit: { limit: 0, windowMs: 100 },
      }),
    ).toThrow(CommandRegistrationError);
    const bueno = defineCommand({
      name: 'bueno',
      data: builder('bueno'),
      execute: () => undefined,
      cooldown: { duration: 10_000, scope: 'user' },
      rateLimit: { limit: 3, windowMs: 10_000 },
    });
    expect(bueno.cooldown?.duration).toBe(10_000);
  });
});

describe('CommandDispatcher con límites', () => {
  it('el cooldown rechaza la segunda ejecución con tiempo restante', async () => {
    const { limits } = limitadores('cmd:cd');
    const ejecutar = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'daily',
        data: builder('daily'),
        execute: ejecutar,
        cooldown: { duration: 60_000, scope: 'user' },
      }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'b', limits });

    expect(await dispatcher.handle(fakeChatInput({ commandName: 'daily' }))).toBe('executed');
    const inter = fakeChatInput({ commandName: 'daily' });
    expect(await dispatcher.handle(inter)).toBe('limited');
    expect(ejecutar).toHaveBeenCalledTimes(1);
    expect(inter.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true, content: expect.stringContaining('s') }),
    );
  });

  it('el rate limit se aplica antes de la autorización y rechaza al cuarto uso', async () => {
    const { limits } = limitadores('cmd:rl');
    const ejecutar = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'tambor',
        data: builder('tambor'),
        execute: ejecutar,
        rateLimit: { limit: 3, windowMs: 10_000, scope: 'user' },
      }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'b', limits });

    for (let i = 0; i < 3; i += 1) {
      expect(await dispatcher.handle(fakeChatInput({ commandName: 'tambor' }))).toBe('executed');
    }
    expect(await dispatcher.handle(fakeChatInput({ commandName: 'tambor' }))).toBe('limited');
    expect(ejecutar).toHaveBeenCalledTimes(3);
  });

  it('políticas por comando independientes: cada comando la suya', async () => {
    const { limits } = limitadores('cmd:por-comando');
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({ name: 'a', data: builder('a'), execute: () => undefined, cooldown: { duration: 60_000, scope: 'command' } }),
    );
    registry.register(
      defineCommand({ name: 'b', data: builder('b'), execute: () => undefined, cooldown: { duration: 60_000, scope: 'command' } }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'b', limits });
    await dispatcher.handle(fakeChatInput({ commandName: 'a' }));
    expect(await dispatcher.handle(fakeChatInput({ commandName: 'a' }))).toBe('limited');
    expect(await dispatcher.handle(fakeChatInput({ commandName: 'b' }))).toBe('executed');
  });

  it('el observador de despacho recibe resultado, duración y sistema limitador', async () => {
    const { limits } = limitadores('cmd:obs');
    const observaciones: DispatchObservation[] = [];
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'eco',
        data: builder('eco'),
        execute: async () => {
          await new Promise((r) => setTimeout(r, 15));
        },
        cooldown: { duration: 60_000 },
      }),
    );
    const dispatcher = createCommandDispatcher({
      registry,
      logger,
      botId: 'b',
      limits,
      onDispatch: (o) => observaciones.push(o),
    });
    await dispatcher.handle(fakeChatInput({ commandName: 'eco' }));
    await dispatcher.handle(fakeChatInput({ commandName: 'eco' }));

    const ejecutada = observaciones.find((o) => o.result === 'executed');
    expect(ejecutada?.durationMs).toBeGreaterThanOrEqual(10);
    const limitada = observaciones.find((o) => o.result === 'limited');
    expect(limitada?.limitedBy).toBe('cooldown');
  });

  it('sin compuerta de límites, las políticas no se aplican (bot sin límites)', async () => {
    const ejecutar = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({ name: 'x', data: builder('x'), execute: ejecutar, cooldown: { duration: 60_000 } }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'b' });
    await dispatcher.handle(fakeChatInput({ commandName: 'x' }));
    expect(await dispatcher.handle(fakeChatInput({ commandName: 'x' }))).toBe('executed');
  });
});
