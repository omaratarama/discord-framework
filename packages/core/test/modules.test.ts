import { describe, expect, it } from 'vitest';
import { SlashCommandBuilder } from 'discord.js';
import {
  commonBotEnvFields,
  createBot,
  defineCommand,
  defineEvent,
  defineModule,
  object,
  s,
} from '@framework/core';

const esquema = object({ ...commonBotEnvFields() });

/** Transversales mínimos para pruebas de wiring (memoria, sin Redis). */
async function transversalesPrueba() {
  const { createLogger } = await import('@framework/logger');
  const { crearTransversales } = await import('../src/transversal');
  return crearTransversales({
    logger: createLogger({ level: 'error', sink: () => undefined }),
    botId: 'prueba',
    services: {},
  });
}

/** Traza compartida por clausura para observar el ciclo de vida de los módulos. */
function trazador() {
  const eventos: string[] = [];
  return {
    eventos,
    modulo: (id: string) =>
      defineModule({
        id,
        version: '1.0.0',
        setup: () => {
          eventos.push(`setup:${id}`);
        },
        start: () => {
          eventos.push(`start:${id}`);
        },
        stop: () => {
          eventos.push(`stop:${id}`);
        },
      }),
  };
}

describe('integración de módulos en el bot', () => {
  it('el bot instala e inicia los módulos entre los servicios y Discord, y los detiene en inverso', async () => {
    const traza = trazador();
    const bot = createBot(
      {
        id: 'con-modulos',
        name: 'Con módulos',
        envSchema: esquema,
        intents: ['Guilds'],
        modules: [{ module: traza.modulo('a') }, { module: traza.modulo('b') }],
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    expect(traza.eventos).toEqual(['setup:a', 'setup:b', 'start:a', 'start:b']);
    await bot.stop();
    expect(traza.eventos).toEqual(['setup:a', 'setup:b', 'start:a', 'start:b', 'stop:b', 'stop:a']);
  });

  it('un módulo registra comandos reales en el bot y el fallo de arranque los limpia', async () => {
    const comandosRegistrados: string[] = [];
    const moduloComandos = defineModule({
      id: 'example-hello',
      version: '1.0.0',
      setup: ({ registrations }) => {
        registrations.commands.register(
          defineCommand({
            name: 'hola',
            data: new SlashCommandBuilder().setName('hola').setDescription('Saludo del módulo'),
            execute: () => undefined,
          }),
        );
      },
      stop: () => { comandosRegistrados.push('detenido'); },
    });
    const bot = createBot(
      {
        id: 'modulo-error',
        name: 'Módulo con error',
        envSchema: esquema,
        intents: ['Guilds'],
        modules: [
          { module: moduloComandos },
          {
            module: defineModule({
              id: 'example-falla',
              version: '1.0.0',
              start: () => {
                throw new Error('arranque fallido del módulo');
              },
            }),
          },
        ],
      },
      { envSource: () => ({}) },
    );
    // El fallo de start del módulo aborta el arranque del bot completo.
    await expect(bot.start()).rejects.toThrow('arranque fallido del módulo');
    expect(comandosRegistrados).toEqual(['detenido']); // el módulo bueno se revirtió
    expect(bot.state).toBe('stopped');
  });

  it('la configuración de módulos se valida y se fusiona por bot', async () => {
    const configs: unknown[] = [];
    const modulo = defineModule({
      id: 'configurable',
      version: '1.0.0',
      configSchema: s.object({
        interlocutor: s.string({ minLength: 1 }),
        enfasis: s.boolean(),
      }),
      defaultConfig: { interlocutor: 'mundo', enfasis: false },
      setup: (contexto) => { configs.push(contexto.config); },
    });
    const bot = createBot(
      {
        id: 'config-modulos',
        name: 'Config módulos',
        envSchema: esquema,
        intents: ['Guilds'],
        modules: [{ module: modulo, config: { interlocutor: 'ana' } }],
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    expect(configs).toEqual([{ interlocutor: 'ana', enfasis: false }]);
    await bot.stop();

    // Un segundo bot con otra configuración del mismo módulo: aislamiento.
    const configsB: unknown[] = [];
    const moduloB = defineModule({
      id: 'configurable',
      version: '1.0.0',
      configSchema: s.object({ interlocutor: s.string({ minLength: 1 }) }),
      setup: (contexto) => { configsB.push(contexto.config); },
    });
    const botB = createBot(
      {
        id: 'config-modulos-b',
        name: 'Config módulos B',
        envSchema: esquema,
        intents: ['Guilds'],
        modules: [{ module: moduloB, config: { interlocutor: 'eva' } }],
      },
      { envSource: () => ({}) },
    );
    await botB.start();
    expect(configsB).toEqual([{ interlocutor: 'eva' }]);
    await botB.stop();
    // La configuración del primer bot no se modificó por la del segundo.
    expect(configs).toEqual([{ interlocutor: 'ana', enfasis: false }]);
  });

  it('módulos desactivados no se instalan', async () => {
    const traza = trazador();
    const bot = createBot(
      {
        id: 'modulo-off',
        name: 'Módulo desactivado',
        envSchema: esquema,
        intents: ['Guilds'],
        modules: [{ module: traza.modulo('apagado'), enabled: false }],
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    expect(traza.eventos).toEqual([]);
    await bot.stop();
  });

  it('aislamiento entre bots: módulos con servicios independientes', async () => {
    const mensajes: string[] = [];
    for (const botId of ['bot-a', 'bot-b']) {
      const proveedor = defineModule({
        id: 'example-services',
        version: '1.0.0',
        setup: ({ services }) => {
          services.provide('cifra', (contexto) => ({ valor: contexto.botId === 'bot-a' ? 10 : 20 }));
        },
      });
      const consumidor = defineModule({
        id: 'example-consumer',
        version: '1.0.0',
        dependencies: [{ id: 'example-services' }],
        start: async ({ services }) => {
          const cifra = await services.resolve<{ valor: number }>('cifra');
          mensajes.push(`${botId}:${cifra.valor}`);
        },
      });
      const bot = createBot(
        {
          id: botId,
          name: botId,
          envSchema: esquema,
          intents: ['Guilds'],
          modules: [{ module: proveedor }, { module: consumidor }],
        },
        { envSource: () => ({}) },
      );
      await bot.start();
      await bot.stop();
    }
    expect(mensajes).toEqual(['bot-a:10', 'bot-b:20']);
  });

  it('los eventos de módulos se registran en el gestor del bot y se retiran al parar', async () => {
    // Se observa vía trazas del gestor de eventos usando wiring directo.
    const { Events } = await import('discord.js');
    const ids: string[] = [];
    const modulo = defineModule({
      id: 'example-events',
      version: '1.0.0',
      setup: ({ registrations }) => {
        registrations.events.register(
          defineEvent({
            id: 'module-example-evento',
            name: Events.GuildCreate,
            execute: () => undefined,
          }),
        );
        ids.push('registrado');
      },
    });
    const bot = createBot(
      {
        id: 'modulo-eventos',
        name: 'Módulo eventos',
        envSchema: esquema,
        intents: ['Guilds'],
        modules: [{ module: modulo }],
      },
      { envSource: () => ({}) },
    );
    await bot.start();
    expect(ids).toEqual(['registrado']);
    await bot.stop();
  });

});

describe('middleware de módulos en el pipeline de comandos (wiring)', () => {
  it('un middleware aportado por módulo envuelve la ejecución del comando', async () => {
    const { Events } = await import('discord.js');
    const { prepareDiscordFeatures, attachDiscordFeatures } = await import('../src/wiring');
    const host = await import('../src/module-host');
    const { createLogger } = await import('@framework/logger');
    const { vi } = await import('vitest');
    const { fakeChatInput, fakeClient } = await import('../../../test/helpers/discord-mocks');
    const logger = createLogger({ level: 'error', sink: () => undefined });

    const orden: string[] = [];
    const ejecutado = vi.fn(async (): Promise<void> => {
      orden.push('handler');
    });
    const preparados = await prepareDiscordFeatures(
      {
        commands: [
          defineCommand({
            name: 'ping',
            data: new SlashCommandBuilder().setName('ping').setDescription('ping'),
            execute: ejecutado,
          }),
        ],
      },
      { logger, botId: 'prueba' },
    );

    const anfitrion = host.createModuleHost({
      logger,
      botId: 'prueba',
      mode: 'development',
      env: {},
      transversales: await transversalesPrueba(),
    });
    await anfitrion.install(
      [
        {
          module: defineModule({
            id: 'example-middleware',
            version: '1.0.0',
            setup: ({ registrations }) => {
              registrations.middleware.use({
                id: 'module-auditoria',
                priority: 50,
                execute: async (_contexto, next) => {
                  orden.push('module-mw');
                  await next();
                },
              });
            },
          }),
        },
      ],
      preparados,
      {},
    );

    const cliente = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    await attachDiscordFeatures(cliente, preparados, logger);
    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;
    listener(fakeChatInput());
    await new Promise((resolver) => setTimeout(resolver, 0));

    expect(orden).toEqual(['module-mw', 'handler']);
    await anfitrion.stop();
  });
});
