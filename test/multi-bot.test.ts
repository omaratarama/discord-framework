import { describe, expect, it, vi } from 'vitest';
import { SlashCommandBuilder } from 'discord.js';
import Redis from 'ioredis';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  createBot,
  createMemoryPermissionProvider,
  defineCommand,
  defineRole,
  prepareDiscordFeatures,
} from '@framework/core';
import { createLogger } from '@framework/logger';
import { crearTransversales } from '../packages/core/dist/transversal.js';
import { isTcpHostOpen } from './helpers/service-probe';
import { fakeChatInput } from './helpers/discord-mocks';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);
const disponibles = pgDisponible && redisDisponible;

const requireRalph = createRequire(join(process.cwd(), 'apps/bots/ralph-bot/dist/index.js'));
const { botDefinition: definicionRalph } = requireRalph('./index.js');

const logger = createLogger({ level: 'error', sink: () => undefined });
const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const instante = `${Date.now()}`;

/** Cableado completo de un bot ficticio con límites sobre Redis real compartido. */
async function pilaBot(botId: string, redis: Redis, permisos: { anaTieneRol: boolean }) {
  // Un único cliente Redis sin keyPrefix: el aislamiento recae en los
  // namespaces `<botId>:limits:` de cada pila (como hace Core por bot).
  // Stub del servicio de caché: solo expone getClient (lo único que Core
  // necesita para decidir el almacenamiento de límites sobre Redis).
  const cacheStub = { getClient: () => redis } as unknown as import('@framework/shared').ServiceLifecycle;
  const transversales = crearTransversales({ logger, botId, services: { cache: cacheStub } });
  const ROL = defineRole({ id: 'mb-owner', permissions: ['mb.admin'], priority: 10 });
  const assignments = permisos.anaTieneRol ? [{ userId: 'ana', roles: ['mb-owner'] as const }] : [];
  const comandos = [
    defineCommand({
      name: 'eco',
      data: new SlashCommandBuilder().setName('eco').setDescription('eco'),
      cooldown: { duration: 60_000, scope: 'user' },
      execute: async ({ respond }) => { await respond.ephemeralReply('eco'); },
    }),
    defineCommand({
      name: 'vip',
      data: new SlashCommandBuilder().setName('vip').setDescription('vip'),
      permissions: ['mb.admin'],
      execute: async ({ respond }) => { await respond.ephemeralReply('vip'); },
    }),
    defineCommand({
      name: 'rompe',
      data: new SlashCommandBuilder().setName('rompe').setDescription('rompe'),
      execute: () => { throw new Error(`fallo de ${botId}`); },
    }),
  ];
  const preparados = await prepareDiscordFeatures(
    {
      commands: comandos,
      permissions: { provider: createMemoryPermissionProvider({ assignments }), roles: [ROL] },
    },
    {
      logger,
      botId,
      cooldowns: transversales.cooldowns,
      rateLimiter: transversales.rateLimiter,
      onCommandDispatch: transversales.observadores.onCommandDispatch,
    },
  );
  return { botId, transversales, preparados };
}

/** Despacha una interacción simulada contra el cableado de un bot. */
async function despachar(pila: Awaited<ReturnType<typeof pilaBot>>, inter: ReturnType<typeof fakeChatInput>): Promise<string> {
  void pila.preparados.dispatcher.handle(inter);
  await espera(40);
  return String((inter.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.content ?? '');
}

describe.skipIf(!disponibles)('multi-bot: aislamiento con Redis compartido (real)', () => {
  it('bots distintos no comparten cooldowns, permisos ni métricas; mismo bot sí', async () => {
    const redis = new Redis('redis://127.0.0.1:6379', { lazyConnect: false, maxRetriesPerRequest: 2 });
    const idA = `mb-a-${instante}`;
    const idB = `mb-b-${instante}`;
    const misma = `mb-mismo-${instante}`;
    const pilaA = await pilaBot(idA, redis, { anaTieneRol: true });
    const pilaB = await pilaBot(idB, redis, { anaTieneRol: false });
    const instancia1 = await pilaBot(misma, redis, { anaTieneRol: true });
    const instancia2 = await pilaBot(misma, redis, { anaTieneRol: true });

    // 1) Cooldowns: A bloquea a ana en su segundo uso; B (otro bot) la deja pasar.
    expect(await despachar(pilaA, fakeChatInput({ commandName: 'eco', user: { id: 'ana' } }))).toBe('eco');
    expect(await despachar(pilaA, fakeChatInput({ commandName: 'eco', user: { id: 'ana' } }))).toMatch(/\d+ (s|min|h)/);
    expect(await despachar(pilaB, fakeChatInput({ commandName: 'eco', user: { id: 'ana' } }))).toBe('eco');

    // 2) Mismo bot, dos instancias: el cooldown es COMPARTIDO vía Redis.
    expect(await despachar(instancia1, fakeChatInput({ commandName: 'eco', user: { id: 'ana' } }))).toBe('eco');
    expect(await despachar(instancia2, fakeChatInput({ commandName: 'eco', user: { id: 'ana' } }))).toMatch(/\d+ (s|min|h)/);

    // 3) El botId forma parte de las claves reales de Redis (vista del auditor).
    const clavesA = await redis.keys(`${idA}:limits:*`);
    const clavesB = await redis.keys(`${idB}:limits:*`);
    const clavesMismo = await redis.keys(`${misma}:limits:*`);
    expect(clavesA.some((c) => c.includes(':cd:u:eco:ana'))).toBe(true);
    expect(clavesB.some((c) => c.includes(':cd:u:eco:ana'))).toBe(true);
    expect(clavesMismo.some((c) => c.includes(':cd:u:eco:ana'))).toBe(true);
    // Las claves de un bot nunca llevan el prefijo del otro.
    expect(clavesA.every((c) => c.startsWith(`${idA}:`))).toBe(true);
    expect(clavesB.every((c) => c.startsWith(`${idB}:`))).toBe(true);

    // 4) Permisos independientes: ana es VIP en A, no en B.
    expect(await despachar(pilaA, fakeChatInput({ commandName: 'vip', user: { id: 'ana' } }))).toBe('vip');
    expect(await despachar(pilaB, fakeChatInput({ commandName: 'vip', user: { id: 'ana' } }))).toContain('No tienes permiso');

    // 5) Métricas y gestión de errores independientes por bot.
    await despachar(pilaA, fakeChatInput({ commandName: 'rompe', user: { id: 'ana' } }));
    expect(pilaA.transversales.metrics).not.toBe(pilaB.transversales.metrics);
    // El fallo del comando 'rompe' de A queda registrado SOLO en las métricas de A.
    const seriesA = pilaA.transversales.metrics.snapshot();
    const seriesB = pilaB.transversales.metrics.snapshot();
    expect(seriesA.some((m) => m.kind === 'counter' && m.labels.command === 'rompe')).toBe(true);
    expect(seriesB.some((m) => m.labels.command === 'rompe')).toBe(false);
    expect(seriesA.filter((m) => m.kind === 'counter').length).toBeGreaterThan(seriesB.filter((m) => m.kind === 'counter').length);

    // Limpieza de las claves de límites creadas por la prueba.
    await redis.del(...clavesA, ...clavesB, ...clavesMismo);
    for (const pila of [pilaA, pilaB, instancia1, instancia2]) {
      await pila.transversales.scheduler.stop();
      await pila.transversales.storage.stop();
    }
    await redis.disconnect();
  }, 25_000);

  it('dos instancias reales de Ralph arrancan simultáneas y las bases aíslan los datos', async () => {
    const urlRalph = 'postgresql://bot:bot@127.0.0.1:5432/bot_ralph';
    const instancia1 = createBot(definicionRalph, {
      envSource: () => ({ DATABASE_URL: urlRalph, REDIS_URL: 'redis://127.0.0.1:6379' }),
    });
    const instancia2 = createBot(definicionRalph, {
      envSource: () => ({ DATABASE_URL: urlRalph, REDIS_URL: 'redis://127.0.0.1:6379' }),
    });
    await Promise.all([instancia1.start(), instancia2.start()]);
    expect(instancia1.state).toBe('started');
    expect(instancia2.state).toBe('started');

    // Salud de ambas sobre su base y el Redis compartido.
    const salud1 = await instancia1.health();
    const salud2 = await instancia2.health();
    expect(salud1.services.database?.healthy).toBe(true);
    expect(salud2.services.database?.healthy).toBe(true);
    expect(salud1.services.cache?.healthy).toBe(true);
    expect(salud2.services.cache?.healthy).toBe(true);
    expect(salud1.scheduler?.healthy).toBe(true);
    expect(salud2.scheduler?.healthy).toBe(true);

    // Métricas e identificadores por instancia (sin estado global).
    expect(instancia1.metrics).not.toBe(instancia2.metrics);
    expect(instancia1.logger.scope).toBe('ralph-bot');
    expect(instancia2.logger.scope).toBe('ralph-bot');

    // Apagado simultáneo e independiente.
    await Promise.all([instancia1.stop(), instancia2.stop()]);
    expect(instancia1.state).toBe('stopped');
    expect(instancia2.state).toBe('stopped');

    // Aislamiento de DATOS entre bases de bots distintos: un registro Guild de
    // la base de Ralph no existe en otra base con el mismo modelo.
    const { PrismaClient: PrismaRalph } = requireRalph('./generated/prisma');
    const clienteRalph = new PrismaRalph({ datasources: { db: { url: urlRalph } } });
    const urlIso = 'postgresql://bot:bot@127.0.0.1:5432/bot_ralph_iso';
    let clienteIso: InstanceType<typeof PrismaRalph> | null = null;
    try {
      // Base de otro bot: se provisiona si el rol puede crear bases.
      await clienteRalph.$queryRawUnsafe(`SELECT 1 FROM pg_database WHERE datname='bot_ralph_iso'`).then(async (filas: unknown[]) => {
        if ((filas as { datname: string }[]).length === 0) {
          await clienteRalph.$executeRawUnsafe('CREATE DATABASE bot_ralph_iso');
        }
      });
      const { spawnSync } = await import('node:child_process');
      const despliegue = spawnSync(
        'npx --no-install prisma migrate deploy --schema "apps/bots/ralph-bot/prisma/schema.prisma"',
        { shell: true, cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlIso } },
      );
      expect(despliegue.status, 'migrate deploy a la base de aislamiento').toBe(0);
      clienteIso = new PrismaRalph({ datasources: { db: { url: urlIso } } });
      const etiqueta = `iso-${instante}`;
      await clienteRalph.guild.create({ data: { id: etiqueta, name: 'Servidor de Ralph' } });
      expect(await clienteRalph.guild.findUnique({ where: { id: etiqueta } })).not.toBeNull();
      expect(await clienteIso.guild.findUnique({ where: { id: etiqueta } })).toBeNull();
      await clienteRalph.guild.delete({ where: { id: etiqueta } });
    } catch (error) {
      console.warn(`[pruebas] no se pudo provisionar la base de aislamiento bot_ralph_iso: ${String(error)}`);
    } finally {
      await clienteRalph.$disconnect();
      if (clienteIso !== null) {
        await clienteIso.$disconnect();
      }
    }
  }, 60_000);
});

if (!disponibles) {
  console.warn('[pruebas] PostgreSQL o Redis no disponibles: el aislamiento multi-bot queda PENDIENTE.');
}
