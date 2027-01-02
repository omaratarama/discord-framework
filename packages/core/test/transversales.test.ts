import { describe, expect, it, vi } from 'vitest';
import { SlashCommandBuilder, Events } from 'discord.js';
import { createBot, defineCommand, defineTask, object, commonBotEnvFields } from '@framework/core';
import type { ErrorReport } from '@framework/shared';
import { createLogger } from '@framework/logger';
import { fakeChatInput, fakeClient } from '../../../test/helpers/discord-mocks';

const esquema = object({ ...commonBotEnvFields() });
const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('transversales integrados en el bot', () => {
  it('las tareas del bot se ejecutan, alimentan métricas y reportan errores clasificados', async () => {
    const informes: ErrorReport[] = [];
    const bot = createBot(
      {
        id: 'transversal-1',
        name: 'Transversal 1',
        envSchema: esquema,
        intents: ['Guilds'],
        tasks: [
          defineTask({
            id: 'latido',
            schedule: { intervalMs: 15 },
            execute: () => undefined,
          }),
          defineTask({
            id: 'rota',
            schedule: { intervalMs: 15 },
            execute: () => {
              throw new Error('tarea rota');
            },
          }),
        ],
        errorHandlers: [(informe) => { informes.push(informe); }],
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    await esperar(90);

    const snapshot = bot.metrics.snapshot();
    const tareasOk = snapshot.find((m) => m.kind === 'counter' && m.name === 'tasks.executed' && m.labels.outcome === 'ok');
    const tareasError = snapshot.find((m) => m.kind === 'counter' && m.name === 'tasks.executed' && m.labels.outcome === 'error');
    expect((tareasOk as { value: number } | undefined)?.value).toBeGreaterThanOrEqual(2);
    expect((tareasError as { value: number } | undefined)?.value).toBeGreaterThanOrEqual(1);
    expect(informes.length).toBeGreaterThanOrEqual(1);
    expect(informes[0]?.category).toBe('scheduler');
    expect(informes[0]?.error).toBeInstanceOf(Error);

    const salud = await bot.health();
    expect(salud.scheduler?.healthy).toBe(true);
    await bot.stop();
    expect(bot.metrics.snapshotDePrefijo('tasks.').length).toBeGreaterThan(0);
  });

  it('comando con cooldown: el despacho limitado queda en métricas y rechaza por tiempo', async () => {
    const bot = createBot(
      {
        id: 'transversal-2',
        name: 'Transversal 2',
        envSchema: esquema,
        intents: ['Guilds'],
        commands: [
          defineCommand({
            name: 'tambor',
            data: new SlashCommandBuilder().setName('tambor').setDescription('Toca el tambor'),
            execute: () => undefined,
            cooldown: { duration: 60_000, scope: 'user' },
            rateLimit: { limit: 2, windowMs: 30_000, scope: 'user' },
          }),
        ],
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    // Despacho vía wiring: el listener central de interacciones.
    const { attachDiscordFeatures, prepareDiscordFeatures } = await import('../src/wiring');
    const { crearTransversales } = await import('../src/transversal');
    const logger = createLogger({ level: 'error', sink: () => undefined });
    const transversales = crearTransversales({ logger, botId: 'transversal-2', services: {} });
    const preparados = await prepareDiscordFeatures(
      {
        commands: [
          defineCommand({
            name: 'tambor',
            data: new SlashCommandBuilder().setName('tambor').setDescription('Toca el tambor'),
            execute: () => undefined,
            cooldown: { duration: 60_000, scope: 'user' },
            rateLimit: { limit: 2, windowMs: 30_000, scope: 'user' },
          }),
        ],
      },
      {
        logger,
        botId: 'transversal-2',
        cooldowns: transversales.cooldowns,
        rateLimiter: transversales.rateLimiter,
        onCommandDispatch: transversales.observadores.onCommandDispatch,
      },
    );
    const cliente = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    await attachDiscordFeatures(cliente, preparados, logger);
    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;

    listener(fakeChatInput({ commandName: 'tambor' }));
    await esperar(20);
    listener(fakeChatInput({ commandName: 'tambor' }));
    await esperar(20);
    const interTercero = fakeChatInput({ commandName: 'tambor' });
    listener(interTercero);
    await esperar(30);

    expect(interTercero.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true, content: expect.stringContaining('s') }),
    );
    const snapshot = transversales.metrics.snapshot();
    const ejecutadas = snapshot.find(
      (m) => m.kind === 'counter' && m.name === 'commands.executed' && m.labels.outcome === 'executed',
    );
    const limitadas = snapshot.find(
      (m) => m.kind === 'counter' && m.name === 'commands.executed' && m.labels.outcome === 'limited',
    );
    const rechazos = snapshot
      .filter((m) => m.kind === 'counter' && m.name === 'limits.rejections')
      .reduce((total, serie) => total + (serie as { value: number }).value, 0);
    expect((ejecutadas as { value: number } | undefined)?.value).toBe(1);
    expect((limitadas as { value: number } | undefined)?.value).toBe(2);
    expect(rechazos).toBe(2); // uno por cooldown y otro por rate limit
    await transversales.scheduler.stop();
    await bot.stop();
  });

  it('aislamiento entre bots: métricas y límites independientes', async () => {
    const crear = (id: string) =>
      createBot(
        {
          id,
          name: id,
          envSchema: esquema,
          intents: ['Guilds'],
          commands: [
            defineCommand({
              name: 'eco',
              data: new SlashCommandBuilder().setName('eco').setDescription('eco'),
              execute: () => undefined,
              cooldown: { duration: 60_000, scope: 'command' },
            }),
          ],
        },
        { envSource: () => ({}) },
      );
    const botA = crear('bot-a');
    const botB = crear('bot-b');
    await botA.start();
    await botB.start();
    expect(botA.metrics).not.toBe(botB.metrics);
    expect(botA.metrics.size).toBe(0);
    expect(botB.metrics.size).toBe(0);
    await botA.stop();
    await botB.stop();
  });
});
