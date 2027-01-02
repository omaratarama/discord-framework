import { describe, expect, it, vi } from 'vitest';
import { Events, SlashCommandBuilder } from 'discord.js';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  attachDiscordFeatures,
  createCacheService,
  createDatabaseService,
  createMemoryPermissionProvider,
  createModuleHost,
  defineButtonHandler,
  defineCommand,
  defineEvent,
  defineMiddleware,
  defineModalHandler,
  defineModule,
  defineRole,
  defineSelectHandler,
  defineTask,
  prepareDiscordFeatures,
} from '@framework/core';
import { createLogger } from '@framework/logger';
import { crearTransversales } from '../packages/core/dist/transversal.js';
import { isTcpHostOpen } from './helpers/service-probe';
import { fakeButton, fakeChatInput, fakeClient, fakeModal, fakeSelect } from './helpers/discord-mocks';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);
const disponibles = pgDisponible && redisDisponible;

/** Cliente Prisma real de la app (ralph-bot, compilado) para la base en vivo. */
const requireApp = createRequire(join(process.cwd(), 'apps/bots/ralph-bot/dist/index.js'));
const { PrismaClient } = requireApp('./generated/prisma');

const BASE_DATOS = 'postgresql://bot:bot@127.0.0.1:5432/bot_ralph';

/** Módulos demo equivalentes a los de una app: servicio + consumidor dependiente. */
const servicioSaludoModule = defineModule({
  id: 'e2e-servicio-saludo',
  version: '1.0.0',
  description: 'Provee el servicio de saludo.',
  setup({ services, logger }) {
    services.provide('saludo-e2e', ({ botId }) => `Servicio de saludo para 'usuario' del bot '${botId}'`);
    logger.info('Servicio de saludo registrado.');
  },
});
const consumidorSaludoModule = defineModule({
  id: 'e2e-consumidor-saludo',
  version: '1.0.0',
  description: 'Consume el servicio declarando la dependencia.',
  dependencies: [{ id: 'e2e-servicio-saludo', version: '^1.0.0' }],
  setup({ registrations, services }) {
    registrations.commands.register(
      defineCommand({
        name: 'saludo-personalizado',
        data: new SlashCommandBuilder().setName('saludo-personalizado').setDescription('Saludo del servicio'),
        async execute({ respond, botId }) {
          const saludo = await services.resolve<string>('saludo-e2e');
          void botId;
          await respond.ephemeralReply(saludo);
        },
      }),
    );
  },
});
// Identificador único por ejecución: los límites viven en Redis y persisten
// entre pruebas; un namespace fresco garantiza estado limpio en cada corrida.
const BOT_ID = `e2e-${process.pid}-${Date.now()}`;
const logger = createLogger({ level: 'error', sink: () => undefined });
const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Flujo end-to-end sobre los sistemas reales del framework: servicios
 * (PostgreSQL con el cliente Prisma de la app y Redis), transversales
 * (límites sobre Redis, planificador, métricas y gestión de errores),
 * componentes de Discord (comandos, eventos, interacciones con permisos,
 * middleware y límites declarativos) y módulos con servicios. Las
 * interacciones de Discord se simulan con los clientes falsos; el resto
 * (base de datos, caché, límites, tareas) es real.
 */
describe.skipIf(!disponibles)('E2E: flujo integrado completo', () => {
  it('arranque completo, despacho, límites, permisos, módulos, métricas y apagado limpio', async () => {
    const informes: unknown[] = [];
    const ordenMiddleware: string[] = [];
    const eventosObservados: string[] = [];
    const tareaEjecutada: string[] = [];

    // --- Servicios reales del bot ---
    const database = createDatabaseService({
      url: BASE_DATOS,
      logger,
      createClient: (url) => new PrismaClient({ datasources: { db: { url } } }),
    });
    const cache = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'e2e:', logger });
    await database.start();
    await cache.start();

    // --- Transversales sobre los servicios (límites en Redis real) ---
    const transversales = crearTransversales({
      logger,
      botId: BOT_ID,
      services: { database, cache },
      errorHandlers: [(informe) => { informes.push(informe); }],
      tasks: [
        defineTask({
          id: 'e2e-pulso',
          schedule: { intervalMs: 15 },
          execute: ({ taskId }) => { tareaEjecutada.push(taskId); },
        }),
      ],
    });
    await transversales.scheduler.start();

    // --- Componentes de Discord: permisos, middleware, límites declarativos ---
    const ROL = defineRole({ id: 'demo-owner', permissions: ['demo.admin'], priority: 100 });
    const proveedor = createMemoryPermissionProvider({
      assignments: [
        { userId: 'ana', roles: ['demo-owner'] },
        { userId: 'carol', roles: ['demo-owner'] },
      ],
    });
    const auditoria = defineMiddleware({
      id: 'e2e-auditoria',
      priority: 50,
      async execute(_ctx, next) { ordenMiddleware.push('auditoria'); await next(); },
    });

    const comandos = [
      defineCommand({
        name: 'comprobar',
        data: new SlashCommandBuilder().setName('comprobar').setDescription('E2E'),
        permissions: ['demo.admin'],
        cooldown: { duration: 60_000, scope: 'user' },
        rateLimit: { limit: 2, windowMs: 10_000, scope: 'user' },
        async execute({ respond }) { await respond.ephemeralReply('comprobado'); },
      }),
      defineCommand({
        name: 'falla',
        data: new SlashCommandBuilder().setName('falla').setDescription('Falla'),
        async execute() { throw new Error('fallo deliberado e2e'); },
      }),
    ];

    const preparados = await prepareDiscordFeatures(
      {
        commands: comandos,
        events: [
          defineEvent({
            id: 'e2e-ready',
            name: Events.ClientReady,
            once: true,
            async execute() { eventosObservados.push('ready'); },
          }),
        ],
        interactionHandlers: [
          defineButtonHandler({
            customId: 'demo:contar:v1',
            cooldown: { duration: 60_000, scope: 'user' },
            async handle({ respond }) { await respond.ephemeralReply('botón'); },
          }),
          defineSelectHandler({
            customId: 'demo:elegir:v1',
            async handle({ respond }) { await respond.ephemeralReply('menú'); },
          }),
          defineModalHandler({
            customId: 'demo:formulario:v1',
            async handle({ respond }) { await respond.ephemeralReply('modal'); },
          }),
        ],
        permissions: { provider: proveedor, roles: [ROL] },
        middleware: [auditoria],
      },
      {
        logger,
        botId: BOT_ID,
        cooldowns: transversales.cooldowns,
        rateLimiter: transversales.rateLimiter,
        onCommandDispatch: transversales.observadores.onCommandDispatch,
        onInteractionDispatch: transversales.observadores.onInteractionDispatch,
        onEvent: transversales.observadores.onEvent,
      },
    );

    // --- Módulos reales de la app demo sobre el cableado completo ---
    const hostModulos = createModuleHost({ logger, botId: BOT_ID, mode: 'development', env: {}, transversales });
    await hostModulos.install(
      [
        { module: servicioSaludoModule },
        { module: consumidorSaludoModule },
      ],
      preparados,
      { database, cache },
    );

    // --- Cliente Discord simulado: adjunta el cableado real ---
    const cliente = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    await attachDiscordFeatures(cliente, preparados, logger);
    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;

    // 1) Comando con permiso concedido, middleware y autorización.
    const interAna = fakeChatInput({ commandName: 'comprobar', user: { id: 'ana' } });
    listener(interAna);
    await espera(30);
    expect(interAna.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true, content: 'comprobado' }));
    expect(ordenMiddleware).toContain('auditoria');

    // 2) Usuario sin rol: denegación efímera genérica (sin permisos internos).
    const interBeto = fakeChatInput({ commandName: 'comprobar', user: { id: 'beto' } });
    listener(interBeto);
    await espera(30);
    expect(interBeto.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true, content: 'No tienes permiso para usar este comando.' }),
    );

    // 3) Cooldown y rate limit sobre Redis real (orden: rl → auth → cd).
    const segunda = fakeChatInput({ commandName: 'comprobar', user: { id: 'ana' } });
    listener(segunda);
    await espera(30);
    expect(String((segunda.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.content)).toMatch(/\d+ (s|min|h)/);
    const carol: unknown[] = [];
    for (let i = 0; i < 3; i += 1) {
      const inter = fakeChatInput({ commandName: 'comprobar', user: { id: 'carol' } });
      carol.push(inter);
      listener(inter);
    }
    await espera(40);
    const mensajesCarol = (carol as { reply: ReturnType<typeof vi.fn> }[]).map((i) => String(i.reply.mock.calls[0]?.[0]?.content ?? ''));
    expect(mensajesCarol[0]).toBe('comprobado');
    expect(mensajesCarol[1]).toMatch(/\d+ (s|min|h)/); // cooldown activo
    expect(mensajesCarol[2]).toMatch(/\d+ (s|min|h)/); // rate limit superado

    // 4) Módulo real: /saludo-personalizado resuelve el servicio de ESTE bot
    //    (el servicio incrusta el botId de su contexto de resolución).
    const interSaludo = fakeChatInput({ commandName: 'saludo-personalizado' });
    listener(interSaludo);
    await espera(50);
    expect(interSaludo.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining(`Servicio de saludo para 'usuario' del bot '${BOT_ID}'`) }),
    );

    // 5) Botón, menú y modal con cooldown del handler.
    const boton1 = fakeButton({ customId: 'demo:contar:v1' });
    listener(boton1);
    const boton2 = fakeButton({ customId: 'demo:contar:v1' });
    listener(boton2);
    listener(fakeSelect({ customId: 'demo:elegir:v1' }));
    listener(fakeModal({ customId: 'demo:formulario:v1' }));
    await espera(50);
    expect(boton1.reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'botón' }));
    expect(boton2.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));

    // 6) Error de comando aislado: informe clasificado y métrica de error.
    const interFalla = fakeChatInput({ commandName: 'falla' });
    listener(interFalla);
    await espera(50);
    expect(interFalla.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'El comando falló inesperadamente. Vuelve a intentarlo.' }),
    );
    expect(informes.length).toBeGreaterThanOrEqual(1);
    expect((informes[0] as { category: string }).category).toBe('command');

    // 7) Evento real por el gestor adjunto al cliente.
    const listenerReady = (cliente.once as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.ClientReady,
    )?.[1] as () => void;
    listenerReady();
    await espera(30);
    expect(eventosObservados).toEqual(['ready']);

    // 8) Transacción real sobre PostgreSQL con el cliente de la app (Guild).
    const etiqueta = `e2e-${Date.now()}`;
    await database.transaction(async (tx) => {
      await tx.guild.create({ data: { id: etiqueta, name: 'Servidor E2E' } });
    });
    const guardado = await database.getClient().guild.findUnique({ where: { id: etiqueta } });
    expect(guardado?.name).toBe('Servidor E2E');
    expect(guardado?.isPresent).toBe(true);
    await database.getClient().guild.delete({ where: { id: etiqueta } });

    // 9) Caché real: ciclo JSON sobre Redis.
    await cache.api().setJson('objeto', { ok: true }, 30);
    expect(await cache.api().getJson<{ ok: boolean }>('objeto')).toEqual({ ok: true });

    // 10) Tarea programada ejecutándose (15 ms de intervalo).
    await espera(60);
    expect(tareaEjecutada.length).toBeGreaterThanOrEqual(2);

    // 11) Métricas: todas las series esperadas alimentadas por el flujo real.
    const nombres = new Set(transversales.metrics.snapshot().map((m) => m.name));
    for (const serie of ['commands.executed', 'commands.duration', 'interactions.processed', 'interactions.duration', 'events.processed', 'tasks.executed', 'tasks.duration', 'limits.rejections']) {
      expect(nombres, serie).toContain(serie);
    }
    const rechazos = transversales.metrics.snapshot()
      .filter((m) => m.kind === 'counter' && m.name === 'limits.rejections')
      .reduce((t, s) => t + (s as { value: number }).value, 0);
    expect(rechazos).toBe(4); // 2 cooldown + 1 rate-limit de comando + 1 cooldown de botón

    // --- Apagado ordenado y sin temporizadores residuales ---
    const antes = contarTemporizadores();
    await hostModulos.stop();
    await transversales.scheduler.stop();
    await transversales.storage.stop();
    await cache.stop();
    await database.stop();
    expect(contarTemporizadores()).toBe(antes);
    expect(transversales.scheduler.size).toBe(0);
  }, 30_000);
});

/** Temporizadores vivos del proceso (Node ≥ 17.3): detección de fugas. */
function contarTemporizadores(): number {
  return (process as unknown as { getActiveResources?: () => object[] }).getActiveResources?.().filter(
    (r) => r.constructor.name === 'Timeout',
  ).length ?? -1;
}

if (!disponibles) {
  console.warn('[pruebas] PostgreSQL o Redis no disponibles: el E2E integrado queda PENDIENTE.');
}
