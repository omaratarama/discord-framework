import { describe, expect, it, vi } from 'vitest';
import { SlashCommandBuilder } from 'discord.js';
import { createCommandDispatcher, createCommandRegistry, defineCommand } from '@framework/commands';
import { createLogger, type Logger } from '@framework/logger';
import { fakeButton, fakeChatInput } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

/** Forma mínima del contexto que estas pruebas inspeccionan. */
interface ContextoPrueba {
  readonly interaction: { commandName: string; replied: boolean };
  readonly respond: { reply(opciones: { content: string; ephemeral: boolean }): Promise<void> };
  readonly botId: string;
}

const builder = (name: string): SlashCommandBuilder =>
  new SlashCommandBuilder().setName(name).setDescription('Comando de prueba');

function dispatcherCon(execute: (context: ContextoPrueba) => void | Promise<void>) {
  const registry = createCommandRegistry();
  registry.register(defineCommand({ name: 'ping', data: builder('ping'), execute }));
  return { dispatcher: createCommandDispatcher({ registry, logger, botId: 'prueba' }), registry };
}

describe('CommandDispatcher: resolución y ejecución', () => {
  it('ejecuta el comando con el contexto tipado', async () => {
    const inter = fakeChatInput();
    const execute = vi.fn(async (contexto: ContextoPrueba) => {
      expect(contexto.interaction).toBe(inter);
    });
    const { dispatcher } = dispatcherCon(execute);

    const resultado = await dispatcher.handle(inter);
    expect(resultado).toBe('executed');
    expect(execute).toHaveBeenCalledTimes(1);
    const contexto = execute.mock.calls[0]?.[0];
    if (contexto === undefined) {
      throw new Error('el contexto no fue entregado al comando');
    }
    expect(contexto.botId).toBe('prueba');
    expect(contexto.respond).toBeDefined();
  });

  it('detecta comandos desconocidos y responde de forma efímera', async () => {
    const { dispatcher } = dispatcherCon(() => undefined);
    const inter = fakeChatInput({ commandName: 'nada' });

    const resultado = await dispatcher.handle(inter);
    expect(resultado).toBe('unknown');
    expect(inter.reply).toHaveBeenCalledWith({ content: 'Este comando no está disponible.', ephemeral: true });
  });

  it('admite un manejador personalizado de comandos desconocidos', async () => {
    const registry = createCommandRegistry();
    const onUnknown = vi.fn(async () => undefined);
    const dispatcher = createCommandDispatcher({ registry, logger, onUnknown });
    const inter = fakeChatInput({ commandName: 'nada' });

    await dispatcher.handle(inter);
    expect(onUnknown).toHaveBeenCalledTimes(1);
    expect(inter.reply).not.toHaveBeenCalled();
  });

  it('ignora interacciones que no son comandos de barra', async () => {
    const { dispatcher } = dispatcherCon(() => undefined);
    expect(await dispatcher.handle(fakeButton())).toBe('ignored');
  });

  it('evita ejecuciones duplicadas cuando la interacción ya fue respondida', async () => {
    const execute = vi.fn(async () => undefined);
    const { dispatcher } = dispatcherCon(execute);
    const inter = fakeChatInput({ replied: true });

    const resultado = await dispatcher.handle(inter);
    expect(resultado).toBe('skipped');
    expect(execute).not.toHaveBeenCalled();
  });

  it('aísla los errores del comando y disculpa de forma efímera', async () => {
    const inter = fakeChatInput();
    const { dispatcher } = dispatcherCon(() => {
      throw new Error('fallo simulado');
    });

    const resultado = await dispatcher.handle(inter);
    expect(resultado).toBe('error');
    expect(inter.reply).toHaveBeenCalledWith({ content: expect.stringContaining('falló'), ephemeral: true });
  });

  it('no intenta disculparse si el comando ya había respondido', async () => {
    const inter = fakeChatInput();
    const { dispatcher } = dispatcherCon(async ({ respond }) => {
      await respond.reply({ content: 'parcial', ephemeral: false });
      throw new Error('fallo tras responder');
    });

    expect(await dispatcher.handle(inter)).toBe('error');
    expect(inter.reply).toHaveBeenCalledTimes(1);
  });
});

describe('CommandDispatcher: subcomandos y grupos', () => {
  const builderConSub = () =>
    new SlashCommandBuilder()
      .setName('config')
      .setDescription('Configuración')
      .addSubcommand((sub) => sub.setName('ver').setDescription('Ver'));

  it('enruta al subcomando declarado', async () => {
    const ver = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'config',
        data: builderConSub(),
        subcommands: { ver },
      }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger });
    const inter = fakeChatInput({
      commandName: 'config',
      options: {
        getSubcommandGroup: vi.fn(() => null),
        getSubcommand: vi.fn(() => 'ver'),
      },
    });

    expect(await dispatcher.handle(inter)).toBe('executed');
    expect(ver).toHaveBeenCalledTimes(1);
  });

  it('enruta a grupos y subcomandos anidados', async () => {
    const editar = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'config',
        data: builderConSub(),
        subcommandGroups: { admin: { editar } },
      }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger });
    const inter = fakeChatInput({
      commandName: 'config',
      options: {
        getSubcommandGroup: vi.fn(() => 'admin'),
        getSubcommand: vi.fn(() => 'editar'),
      },
    });

    expect(await dispatcher.handle(inter)).toBe('executed');
    expect(editar).toHaveBeenCalledTimes(1);
  });

  it('reporta ramas sin ejecutor como error del comando', async () => {
    const registry = createCommandRegistry();
    registry.register(defineCommand({ name: 'config', data: builderConSub(), subcommands: { ver: () => undefined } }));
    const dispatcher = createCommandDispatcher({ registry, logger });
    const inter = fakeChatInput({
      commandName: 'config',
      options: {
        getSubcommandGroup: vi.fn(() => null),
        getSubcommand: vi.fn(() => 'borrar'),
      },
    });

    expect(await dispatcher.handle(inter)).toBe('error');
    expect(inter.reply).toHaveBeenCalledWith({ content: expect.stringContaining('falló'), ephemeral: true });
  });
});

describe('CommandDispatcher: aislamiento entre bots', () => {
  it('registros independientes no comparten comandos', async () => {
    const executeA = vi.fn(async () => undefined);
    const executeB = vi.fn(async () => undefined);
    const registryA = createCommandRegistry();
    const registryB = createCommandRegistry();
    registryA.register(defineCommand({ name: 'ping', data: builder('ping'), execute: executeA }));
    registryB.register(defineCommand({ name: 'saludo', data: builder('saludo'), execute: executeB }));
    const dispatcherA = createCommandDispatcher({ registry: registryA, logger, botId: 'a' });
    const dispatcherB = createCommandDispatcher({ registry: registryB, logger, botId: 'b' });

    await dispatcherA.handle(fakeChatInput({ commandName: 'ping' }));
    expect(executeA).toHaveBeenCalledTimes(1);
    expect(executeB).not.toHaveBeenCalled();

    const resultado = await dispatcherB.handle(fakeChatInput({ commandName: 'ping' }));
    expect(resultado).toBe('unknown');
    expect(executeB).not.toHaveBeenCalled();
  });
});
