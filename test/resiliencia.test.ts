import { describe, expect, it, vi } from 'vitest';
import { Events, SlashCommandBuilder } from 'discord.js';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  attachDiscordFeatures,
  createCacheService,
  createDatabaseService,
  createModuleHost,
  defineCommand,
  defineEvent,
  defineModule,
  defineTask,
  prepareDiscordFeatures,
} from '@framework/core';
import { createEventManager } from '@framework/events';
import { createScheduler } from '@framework/scheduler';
import { createCooldownManager } from '@framework/limits';
import { createLogger, type Logger } from '@framework/logger';
import { crearTransversales } from '../packages/core/dist/transversal.js';
import { isTcpHostOpen } from './helpers/service-probe';
import { fakeChatInput, fakeClient } from './helpers/discord-mocks';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);
const disponibles = pgDisponible && redisDisponible;

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('resiliencia: fallos controlados con comportamiento documentado', () => {
  it('una interacción que revienta el despacho queda aislada: el bot sigue vivo', async () => {
    const noControladas: unknown[] = [];
    const alNoManejar = (razon: unknown): void => { noControladas.push(razon); };
    process.on('unhandledRejection', alNoManejar);

    const preparados = await prepareDiscordFeatures(
      {
        commands: [
          defineCommand({
            name: 'vivo',
            data: new SlashCommandBuilder().setName('vivo').setDescription('vivo'),
            execute: async ({ respond }) => { await respond.ephemeralReply('vivo'); },
          }),
        ],
      },
      { logger, botId: 'res-aislamiento' },
    );
    const cliente = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    await attachDiscordFeatures(cliente, preparados, logger);
    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;

    // Interacción malformada: sin usuario → construir el contexto revienta
    // antes del try interno del dispatcher; el listener la aísla y registra.
    const malformada = fakeChatInput({ user: undefined });
    (malformada as unknown as { user: undefined }).user = undefined;
    listener(malformada);
    await espera(50);

    // El pipeline sigue operativo para interacciones válidas.
    const valida = fakeChatInput({ commandName: 'vivo' });
    listener(valida);
    await espera(50);
    expect(valida.reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'vivo' }));
    await espera(50);
    expect(noControladas).toHaveLength(0); // jamás escaló a unhandledRejection
    process.off('unhandledRejection', alNoManejar);
  });

  it('un observador de eventos que falla queda aislado (el listener no envenena el proceso)', async () => {
    const avisos: string[] = [];
    const gestorErrores = createLogger({ level: 'warn', sink: (linea) => avisos.push(linea) });
    const manager = createEventManager({ logger: gestorErrores, botId: 'b', onResult: () => { throw new Error('hook roto'); } });
    const evento = defineEvent({ id: 'ok-evento', name: Events.ClientReady, execute: () => undefined });
    await expect(manager.invoke(evento, [], fakeClient())).resolves.toBeUndefined();
    expect(avisos.some((l) => l.includes('observador de eventos falló'))).toBe(true);
  });

  it('un gancho de tareas que falla queda aislado y la tarea sigue programada', async () => {
    let ejecuciones = 0;
    const scheduler = createScheduler({
      logger,
      onTaskResult: () => { throw new Error('hook roto'); },
      onTaskError: () => { throw new Error('hook roto'); },
    });
    scheduler.register(
      defineTask({
        id: 'resistente',
        schedule: { intervalMs: 15 },
        execute: () => { ejecuciones += 1; },
      }),
    );
    await scheduler.start();
    await espera(80);
    await scheduler.stop();
    expect(ejecuciones).toBeGreaterThanOrEqual(3); // el hook roto no detuvo la tarea
  });
});

describe.skipIf(!disponibles)('resiliencia con servicios reales (PostgreSQL y Redis)', () => {
  const requireApp = createRequire(join(process.cwd(), 'apps/bots/ralph-bot/dist/index.js'));
  const { PrismaClient } = requireApp('./generated/prisma') as {
    PrismaClient: new (o: { datasources: { db: { url: string } } }) => import('@framework/database').DatabaseClient;
  };

  it('PostgreSQL: URL inalcanzable produce error claro, sin simulación de éxito', async () => {
    const servicio = createDatabaseService({
      url: 'postgresql://bot:bot@127.0.0.1:5999/base_inexistente',
      logger,
      createClient: (url) => new PrismaClient({ datasources: { db: { url } } }),
    });
    await expect(servicio.start()).rejects.toThrow('No se pudo conectar a PostgreSQL');
    expect((await servicio.health()).healthy).toBe(false);
  });

  it('PostgreSQL: cierre del servicio → errores claros, salud degradada, sin conexiones zombis', async () => {
    const servicio = createDatabaseService({
      url: 'postgresql://bot:bot@127.0.0.1:5432/bot_secundario',
      logger,
      createClient: (url) => new PrismaClient({ datasources: { db: { url } } }),
    });
    await servicio.start();
    await servicio.stop();
    expect((await servicio.health()).healthy).toBe(false);
    expect(() => servicio.getClient()).toThrow('no está iniciado');
  });

  it('Redis caído: cooldowns fail-closed por defecto y fail-open solo si se autoriza', async () => {
    const almacenMuerto = {
      consumeCooldown: async (): Promise<number> => { throw new Error('conexión perdida'); },
      peekCooldown: async (): Promise<number> => 0,
      clearCooldown: async (): Promise<boolean> => false,
      consumeWindow: async (): Promise<{ count: number; resetMs: number }> => { throw new Error('conexión perdida'); },
      consumeToken: async (): Promise<{ allowed: boolean; waitMs: number; tokens: number }> => { throw new Error('conexión perdida'); },
      clearExpired: async (): Promise<number> => 0,
      stop: async (): Promise<void> => undefined,
    };
    const cerrado = createCooldownManager({ storage: almacenMuerto, logger });
    const abierto = createCooldownManager({ storage: almacenMuerto, logger, onStorageFailure: 'allow' });
    const politica = { duration: 1_000 };
    const accion = { commandName: 'x', userId: 'u' };
    const cerrado1 = await cerrado.consume(accion, politica);
    const abierto1 = await abierto.consume(accion, politica);
    expect(cerrado1.allowed).toBe(false); // fail-closed: sin almacen no se concede uso
    expect(cerrado1.degraded).toBe(true);
    expect(abierto1.allowed).toBe(true); // fail-open autorizado explícitamente
    expect(abierto1.degraded).toBe(true);

    // La caché falla rápido al arranque con un mensaje claro (fallo honesto,
    // no éxito simulado); la degradación en ejecución ya está cubierta por
    // las pruebas de reconexión y por la política de límites de arriba.
    const cache = createCacheService({ url: 'redis://127.0.0.1:5999', prefix: 'res:', logger });
    await expect(cache.start()).rejects.toThrow('No se pudo conectar a Redis');
    expect((await cache.health()).healthy).toBe(false);
  });

  it('módulos: el fallo de instalación cancela las tareas ya registradas (sin residuos)', async () => {
    const transversales = crearTransversales({ logger, botId: 'res-mod', services: {} });
    await transversales.scheduler.start();
    const preparados = await prepareDiscordFeatures({}, { logger, botId: 'res-mod' });
    const host = createModuleHost({ logger, botId: 'res-mod', mode: 'development', env: {}, transversales });
    await expect(
      host.install(
        [
          {
            module: defineModule({
              id: 'bueno-con-tarea',
              version: '1.0.0',
              setup: ({ tasks, registrations }) => {
                tasks.register(defineTask({ id: 'tarea-del-modulo', schedule: { intervalMs: 10_000 }, execute: () => undefined }));
                registrations.commands.register(
                  defineCommand({
                    name: 'del-modulo',
                    data: new SlashCommandBuilder().setName('del-modulo').setDescription('x'),
                    execute: () => undefined,
                  }),
                );
              },
            }),
          },
          {
            module: defineModule({
              id: 'malo',
              version: '1.0.0',
              setup: () => { throw new Error('instalación rota'); },
            }),
          },
        ],
        preparados,
        {},
      ),
    ).rejects.toThrow('instalación rota');
    // La reversión retiró TODO lo del módulo bueno: comando, tarea y temporizadores.
    expect(transversales.scheduler.taskIds()).toEqual([]);
    expect(preparados.registry.get('del-modulo')).toBeUndefined();
    await transversales.scheduler.stop();
    await transversales.storage.stop();
  });

  it('scheduler: el apagado espera la ejecución en curso y luego corta', async () => {
    let terminadas = 0;
    let enCurso = false;
    const scheduler = createScheduler({ logger });
    scheduler.register(
      defineTask({
        id: 'lenta',
        schedule: { intervalMs: 30 },
        async execute() {
          enCurso = true;
          await espera(150);
          terminadas += 1;
          enCurso = false;
        },
      }),
    );
    await scheduler.start();
    await espera(45); // la tarea disparó (~30 ms) y está en curso (duerme 150 ms)
    expect(enCurso).toBe(true);
    const promesaParada = scheduler.stop();
    await espera(30);
    expect(enCurso).toBe(true); // el apagado no mata la ejecución en curso
    await promesaParada;
    expect(terminadas).toBe(1); // la esperó hasta completarse
    const alCorte = terminadas;
    await espera(150);
    expect(terminadas).toBe(alCorte); // nada volvió a ejecutarse tras el corte
  });
});
