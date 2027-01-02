import { describe, expect, it, vi } from 'vitest';
import { SlashCommandBuilder } from 'discord.js';
import Redis from 'ioredis';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  createCacheService,
  createDatabaseService,
  defineCommand,
  defineMiddleware,
  defineTask,
  prepareDiscordFeatures,
} from '@framework/core';
import { createScheduler } from '@framework/scheduler';
import { createLogger } from '@framework/logger';
import { crearTransversales } from '../packages/core/dist/transversal.js';
import { isTcpHostOpen } from './helpers/service-probe';
import { fakeChatInput } from './helpers/discord-mocks';
import { EventEmitter } from 'node:events';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);
const disponibles = pgDisponible && redisDisponible;

const requireApp = createRequire(join(process.cwd(), 'apps/bots/ralph-bot/dist/index.js'));
const { PrismaClient } = requireApp('./generated/prisma');
const logger = createLogger({ level: 'error', sink: () => undefined });

/** Cifras medidas en esta ejecución (se informan, no se inventan). */
const medidas: string[] = [];
const anotar = (texto: string): void => {
  medidas.push(texto);
  console.info(`[carga] ${texto}`);
};

function contarTemporizadores(): number {
  return (process as unknown as { getActiveResources?: () => object[] }).getActiveResources?.().filter(
    (r) => r.constructor.name === 'Timeout',
  ).length ?? -1;
}

describe.skipIf(!disponibles)('carga y concurrencia (cifras medidas en esta corrida)', () => {
  it('despacho masivo concurrente con pipeline completo', async () => {
    const redis = new Redis('redis://127.0.0.1:6379', { lazyConnect: false, maxRetriesPerRequest: 2 });
    const botId = `carga-${Date.now()}`;
    // Stub del servicio de caché: solo expone getClient (lo único que Core
    // necesita para decidir el almacenamiento de límites sobre Redis).
    const cacheStub = { getClient: () => redis } as unknown as import('@framework/shared').ServiceLifecycle;
    const transversales = crearTransversales({ logger, botId, services: { cache: cacheStub } });
    const trazado = defineMiddleware({
      id: 'carga-traza',
      priority: 50,
      async execute(_ctx, next) { await next(); },
    });
    const preparados = await prepareDiscordFeatures(
      {
        commands: [
          defineCommand({
            name: 'masivo',
            data: new SlashCommandBuilder().setName('masivo').setDescription('carga'),
            middleware: [trazado],
            execute: async ({ respond }) => { await respond.ephemeralReply('ok'); },
          }),
          defineCommand({
            name: 'tocado',
            data: new SlashCommandBuilder().setName('tocado').setDescription('rate'),
            rateLimit: { limit: 10, windowMs: 5_000, scope: 'user' },
            execute: async ({ respond }) => { await respond.ephemeralReply('ok'); },
          }),
        ],
        middleware: [trazado],
      },
      {
        logger,
        botId,
        cooldowns: transversales.cooldowns,
        rateLimiter: transversales.rateLimiter,
        onCommandDispatch: transversales.observadores.onCommandDispatch,
      },
    );

    // 200 despachos concurrentes por el pipeline completo (middleware + handler).
    const rssAntes = process.memoryUsage().rss;
    const t0 = Date.now();
    const lote = Array.from({ length: 200 }, (_, i) =>
      preparados.dispatcher.handle(fakeChatInput({ commandName: 'masivo', user: { id: `u-${i}` } })),
    );
    const resultados = await Promise.all(lote);
    const dt = Date.now() - t0;
    expect(resultados.filter((r) => r === 'executed')).toHaveLength(200);
    anotar(`despacho concurrente: 200 interacciones en ${dt} ms (${Math.round((200 / dt) * 1000)} despachos/s)`);

    // 100 despachos concurrentes contra rate limit 10: pasan exactamente 10.
    const t1 = Date.now();
    const limite = Array.from({ length: 100 }, () =>
      preparados.dispatcher.handle(fakeChatInput({ commandName: 'tocado', user: { id: 'mismo' } })),
    );
    const limitados = await Promise.all(limite);
    expect(limitados.filter((r) => r === 'executed')).toHaveLength(10);
    expect(limitados.filter((r) => r === 'limited')).toHaveLength(90);
    anotar(`rate limit concurrente: 100 contra límite 10 → exactamente 10 permitidas en ${Date.now() - t1} ms`);

    // Listener del cliente real: 30 ciclos attach/dispose sin crecimiento.
    const { attachDiscordFeatures } = await import('@framework/core');
    const cliente = new EventEmitter() as unknown as { on: unknown; once: unknown; off: unknown; application: unknown };
    (cliente as unknown as Record<string, unknown>).application = { commands: { set: vi.fn(async (p: unknown[]) => p) } };
    const cuenta = (): number => (cliente as unknown as EventEmitter).listenerCount('interactionCreate');
    for (let i = 0; i < 30; i += 1) {
      const adjunto = await attachDiscordFeatures(cliente as never, preparados, logger);
      adjunto.dispose(cliente as never);
    }
    expect(cuenta()).toBe(0);
    anotar('listeners: 30 ciclos attach/dispose → contador de listeners vuelve a 0 (sin fuga)');

    // Métricas exactas bajo carga (contadores atómicos en el hilo único de Node).
    const contador = transversales.metrics.counter('carga.contador');
    const t2 = Date.now();
    for (let i = 0; i < 50_000; i += 1) { contador.increment(); }
    expect(transversales.metrics.snapshot().find((m) => m.name === 'carga.contador')).toMatchObject({ value: 50_000 });
    anotar(`métricas: 50 000 incrementos exactos en ${Date.now() - t2} ms`);

    const rssDespues = process.memoryUsage().rss;
    anotar(`memoria: RSS ${Math.round((rssAntes) / 1024 / 1024)} → ${Math.round(rssDespues / 1024 / 1024)} MB (delta ${Math.round((rssDespues - rssAntes) / 1024 / 1024)} MB)`);
    expect(rssDespues - rssAntes).toBeLessThan(150 * 1024 * 1024);

    // Limpieza de claves de límites y sin temporizadores residuales.
    const claves = await redis.keys(`${botId}:limits:*`);
    if (claves.length > 0) { await redis.del(...claves); }
    const antes = contarTemporizadores();
    await transversales.scheduler.stop();
    await transversales.storage.stop();
    await redis.disconnect();
    expect(contarTemporizadores()).toBe(antes);
    anotar('temporizadores: el scheduler en reposo no deja temporizadores activos');
  }, 60_000);

  it('cache-aside con single-flight, transacciones y scheduler bajo carga (servicios reales)', async () => {
    // --- Cache-aside: 30 lecturas concurrentes de la misma clave → 1 carga.
    const cache = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: `carga-cache-${Date.now()}:`, logger });
    await cache.start();
    let cargas = 0;
    const api = cache.api();
    const lecturas = await Promise.all(
      Array.from({ length: 30 }, () => api.cached({ key: 'costoso', ttlSeconds: 30, load: async () => { cargas += 1; return { v: 1 }; } })),
    );
    expect(lecturas).toHaveLength(30);
    expect(cargas).toBe(1);
    anotar('cache-aside: 30 lecturas concurrentes → exactamente 1 carga desde la fuente (single-flight)');
    await cache.stop();

    // --- Transacciones concurrentes sobre PostgreSQL real (20 tx × 5 filas).
    const database = createDatabaseService({
      url: 'postgresql://bot:bot@127.0.0.1:5432/bot_ralph',
      logger,
      createClient: (url) => new PrismaClient({ datasources: { db: { url } } }),
    });
    await database.start();
    const etiqueta = `carga-${Date.now()}`;
    const t0 = Date.now();
    const transacciones = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        database.transaction(async (tx) => {
          for (let j = 0; j < 5; j += 1) {
            await tx.guild.create({ data: { id: `${etiqueta}-${i}-${j}`, name: 'Carga' } });
          }
        }),
      ),
    );
    expect(transacciones).toHaveLength(20);
    const filas = await database.getClient().guild.findMany({ where: { id: { startsWith: etiqueta } } });
    expect(filas).toHaveLength(100); // 20×5: sin pérdidas ni duplicados bajo concurrencia
    anotar(`transacciones: 20 concurrentes × 5 inserciones = 100 filas exactas en ${Date.now() - t0} ms`);
    await database.getClient().guild.deleteMany({ where: { id: { startsWith: etiqueta } } });
    await database.stop();

    // --- Scheduler: 20 tareas paralelas de intervalo sin solapamientos por tarea.
    const scheduler = createScheduler({ logger, botId: 'carga-tasks' });
    let ejecuciones = 0;
    let solapadas = 0;
    const activasPorTarea = new Map<string, number>();
    for (let i = 0; i < 20; i += 1) {
      scheduler.register(
        defineTask({
          id: `tarea-${i}`,
          schedule: { intervalMs: 12 },
          async execute({ taskId }) {
            const activas = (activasPorTarea.get(taskId) ?? 0) + 1;
            activasPorTarea.set(taskId, activas);
            if (activas > 1) { solapadas += 1; } // una misma tarea nunca se solapa
            ejecuciones += 1;
            await new Promise((r) => setTimeout(r, 8));
            activasPorTarea.set(taskId, (activasPorTarea.get(taskId) ?? 1) - 1);
          },
        }),
      );
    }
    await scheduler.start();
    await new Promise((r) => setTimeout(r, 260));
    await scheduler.stop();
    const alParar = ejecuciones;
    await new Promise((r) => setTimeout(r, 120));
    expect(ejecuciones).toBe(alParar); // el apagado corta de verdad: nada sigue corriendo
    anotar(`scheduler: ${ejecuciones} ejecuciones de 20 tareas en ~260 ms, ${solapadas} solapamientos por tarea`);
    expect(solapadas).toBe(0);
    expect(ejecuciones).toBeGreaterThan(40);
  }, 60_000);
});

if (!disponibles) {
  console.warn('[pruebas] PostgreSQL o Redis no disponibles: las pruebas de carga quedan PENDIENTES.');
}
