import { describe, expect, it, vi } from 'vitest';
import { Events, SlashCommandBuilder } from 'discord.js';
import {
  attachDiscordFeatures,
  prepareDiscordFeatures,
  BotStartupError,
  defineEvent,
  defineCommand,
  defineButtonHandler,
  buildCustomId,
  createMemoryPermissionProvider,
  defineMiddleware,
  type ActionContext,
} from '@framework/core';
import { defineRole } from '@framework/permissions';
import { createLogger, type Logger } from '@framework/logger';
import { fakeButton, fakeChatInput, fakeClient } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const base = { logger, botId: 'prueba' };

const builder = (name: string): SlashCommandBuilder =>
  new SlashCommandBuilder().setName(name).setDescription('Comando de prueba');

const ID_BOTON = buildCustomId({ namespace: 'ping', name: 'refrescar' });

describe('prepareDiscordFeatures', () => {
  it('construye los componentes del bot desde sus rasgos', async () => {
    const comando = defineCommand({ name: 'ping', data: builder('ping'), execute: () => undefined });
    const evento = defineEvent({ id: 'log', name: Events.GuildCreate, execute: () => undefined });
    const handler = defineButtonHandler({ customId: ID_BOTON, handle: () => undefined });

    const preparados = await prepareDiscordFeatures({ commands: [comando], events: [evento], interactionHandlers: [handler] }, base);
    expect(preparados.registry.size).toBe(1);
    expect(preparados.events.size).toBe(1);
    expect(preparados.router.size).toBe(1);
    expect(preparados.commandSync.scope).toBe('global');
  });

  it('valida duplicados de comandos aunque no haya conexión a Discord', async () => {
    const comando = defineCommand({ name: 'ping', data: builder('ping'), execute: () => undefined });
    await expect(prepareDiscordFeatures({ commands: [comando, comando] }, base)).rejects.toThrow(BotStartupError);
  });

  it('exige guildId cuando el ámbito de registro es guild', async () => {
    await expect(prepareDiscordFeatures({ commandSync: { scope: 'guild' } }, base)).rejects.toThrow('guildId');
    expect(() =>
      prepareDiscordFeatures({ commandSync: { scope: 'guild', guildId: '123' } }, base),
    ).not.toThrow();
  });
});

describe('attachDiscordFeatures', () => {
  it('adjunta eventos, enruta interacciones y sincroniza comandos globales', async () => {
    const execute = vi.fn(async () => undefined);
    const handle = vi.fn(async () => undefined);
    const preparados = await prepareDiscordFeatures(
      {
        commands: [defineCommand({ name: 'ping', data: builder('ping'), execute })],
        events: [defineEvent({ id: 'log', name: Events.GuildCreate, execute: () => undefined })],
        interactionHandlers: [defineButtonHandler({ customId: ID_BOTON, handle })],
      },
      base,
    );

    const cliente = fakeClient({
      application: { commands: { set: vi.fn(async (payloads: unknown[]) => payloads) } },
    });
    const adjunto = await attachDiscordFeatures(cliente, preparados, logger);

    // Eventos adjuntados.
    expect(cliente.on).toHaveBeenCalledWith(Events.GuildCreate, expect.any(Function));
    // Enrutado centralizado de interacciones.
    expect(cliente.on).toHaveBeenCalledWith(Events.InteractionCreate, expect.any(Function));
    // Comandos sincronizados con el payload serializado.
    const set = (cliente as unknown as { application: { commands: { set: ReturnType<typeof vi.fn> } } }).application
      .commands.set;
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0]?.[0]).toEqual([expect.objectContaining({ name: 'ping', description: 'Comando de prueba' })]);

    // Una interacción de comando ejecuta el comando; una de botón, el handler.
    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;
    listener(fakeChatInput());
    listener(fakeButton());
    await new Promise((resolver) => setTimeout(resolver, 0));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(handle).toHaveBeenCalledTimes(1);

    adjunto.dispose(cliente);
    expect(cliente.off).toHaveBeenCalledWith(Events.InteractionCreate, expect.any(Function));
    expect(cliente.off).toHaveBeenCalledWith(Events.GuildCreate, expect.any(Function));
  });

  it('sincroniza en el servidor indicado con ámbito guild', async () => {
    const preparados = await prepareDiscordFeatures(
      {
        commands: [defineCommand({ name: 'ping', data: builder('ping'), execute: () => undefined })],
        commandSync: { scope: 'guild', guildId: '999' },
      },
      base,
    );
    const setGuild = vi.fn(async (payloads: unknown[]) => payloads);
    const cliente = fakeClient({ guilds: { fetch: vi.fn(async () => ({ commands: { set: setGuild } })) } });

    await attachDiscordFeatures(cliente, preparados, logger);
    expect(setGuild).toHaveBeenCalledTimes(1);
    expect((cliente as unknown as { guilds: { fetch: ReturnType<typeof vi.fn> } }).guilds.fetch).toHaveBeenCalledWith(
      '999',
    );
  });

  it('no registra nada ante Discord cuando no hay comandos', async () => {
    const preparados = await prepareDiscordFeatures({}, base);
    const cliente = fakeClient({
      application: { commands: { set: vi.fn(async (payloads: unknown[]) => payloads) } },
    });
    await attachDiscordFeatures(cliente, preparados, logger);
    const set = (cliente as unknown as { application: { commands: { set: ReturnType<typeof vi.fn> } } }).application
      .commands.set;
    expect(set).not.toHaveBeenCalled();
  });

  it('falla de forma explícita si la sincronización de comandos falla', async () => {
    const preparados = await prepareDiscordFeatures(
      { commands: [defineCommand({ name: 'ping', data: builder('ping'), execute: () => undefined })] },
      base,
    );
    const cliente = fakeClient({
      application: {
        commands: {
          set: vi.fn(async () => {
            throw new Error('401 Unauthorized');
          }),
        },
      },
    });
    await expect(attachDiscordFeatures(cliente, preparados, logger)).rejects.toThrow(BotStartupError);
  });

  it('mantiene los componentes aislados entre bots', async () => {
    const executeA = vi.fn(async () => undefined);
    const handleB = vi.fn(async () => undefined);
    const preparadosA = await prepareDiscordFeatures(
      { commands: [defineCommand({ name: 'ping', data: builder('ping'), execute: executeA })] },
      { logger, botId: 'bot-a' },
    );
    const preparadosB = await prepareDiscordFeatures(
      { interactionHandlers: [defineButtonHandler({ customId: ID_BOTON, handle: handleB })] },
      { logger, botId: 'bot-b' },
    );

    const clienteA = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    const clienteB = fakeClient();
    await attachDiscordFeatures(clienteA, preparadosA, logger);
    await attachDiscordFeatures(clienteB, preparadosB, logger);

    const setA = (clienteA as unknown as { application: { commands: { set: ReturnType<typeof vi.fn> } } })
      .application.commands.set;
    const payloadsA = setA.mock.calls[0]?.[0] as { name: string }[];
    expect(payloadsA.map((p) => p.name)).toEqual(['ping']);
    expect(clienteB.on).toHaveBeenCalledWith(Events.InteractionCreate, expect.any(Function));

    // El botón solo enruta al handler del bot B (registro de A no lo contiene).
    const listenerB = (clienteB.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;
    listenerB(fakeButton());
    await new Promise((resolver) => setTimeout(resolver, 0));
    expect(handleB).toHaveBeenCalledTimes(1);
    expect(executeA).not.toHaveBeenCalled();
  });
});

describe('prepareDiscordFeatures: permisos y middleware globales', () => {
  const roles = [defineRole({ id: 'owner', permissions: ['bot.admin'] })];
  const auditoria = defineMiddleware({
    id: 'auditoria',
    async execute(_c, next) {
      await next();
    },
  });

  function permisos() {
    return {
      roles,
      provider: createMemoryPermissionProvider({ assignments: [{ userId: 'usuario-prueba', roles: ['owner'] }] }),
    };
  }

  it('construye el autorizador desde la configuración de permisos', async () => {
    const preparados = await prepareDiscordFeatures({ permissions: permisos(), middleware: [auditoria] }, base);
    expect(preparados.authorizer).toBeDefined();
  });

  it('el comando protegido se ejecuta para el propietario y se deniega al resto', async () => {
    const execute = vi.fn(async () => undefined);
    const preparados = await prepareDiscordFeatures(
      {
        permissions: permisos(),
        middleware: [auditoria],
        commands: [defineCommand({ name: 'admin', data: builder('admin'), permissions: ['bot.admin'], execute })],
      },
      base,
    );
    const cliente = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    await attachDiscordFeatures(cliente, preparados, logger);

    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;
    listener(fakeChatInput({ commandName: 'admin' }));
    listener(fakeChatInput({ commandName: 'admin', user: { id: 'otro-usuario' } }));
    await new Promise((resolver) => setTimeout(resolver, 0));

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('el middleware global envuelve comandos e interacciones', async () => {
    const acciones: string[] = [];
    const audit = defineMiddleware({
      id: 'auditoria-v',
      async execute(contexto: ActionContext, next) {
        acciones.push(`${contexto.action.source}:${contexto.action.id}`);
        await next();
      },
    });
    const execute = vi.fn(async () => undefined);
    const handle = vi.fn(async () => undefined);
    const preparados = await prepareDiscordFeatures(
      {
        middleware: [audit],
        commands: [defineCommand({ name: 'ping', data: builder('ping'), execute })],
        interactionHandlers: [defineButtonHandler({ customId: ID_BOTON, handle })],
      },
      base,
    );
    const cliente = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    await attachDiscordFeatures(cliente, preparados, logger);

    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls.find(
      ([evento]) => evento === Events.InteractionCreate,
    )?.[1] as (interaccion: unknown) => void;
    listener(fakeChatInput());
    listener(fakeButton());
    await new Promise((resolver) => setTimeout(resolver, 0));

    expect(acciones).toHaveLength(2);
    expect(acciones).toEqual(expect.arrayContaining(['command:ping', `button:${ID_BOTON}`]));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('sin configuración de permisos no hay autorizador (los handlers sin requisitos funcionan)', async () => {
    const preparados = await prepareDiscordFeatures({}, base);
    expect(preparados.authorizer).toBeUndefined();
  });
});
