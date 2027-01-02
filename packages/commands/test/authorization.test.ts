import { describe, expect, it, vi } from 'vitest';
import { SlashCommandBuilder } from 'discord.js';
import {
  createCommandDispatcher,
  createCommandRegistry,
  defineCommand,
  type CommandContext,
} from '@framework/commands';
import { defineMiddleware } from '@framework/middleware';
import {
  createMemoryPermissionProvider,
  createPermissionManager,
  defineRole,
  type Authorizer,
} from '@framework/permissions';
import { createLogger, type Logger } from '@framework/logger';
import { fakeChatInput } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

const builder = (name: string): SlashCommandBuilder =>
  new SlashCommandBuilder().setName(name).setDescription('Comando de prueba');

function autorizadorCon(roles: ReturnType<typeof defineRole>[], asignaciones: Parameters<typeof createMemoryPermissionProvider>[0]['assignments']): Authorizer {
  const manager = createPermissionManager({
    provider: createMemoryPermissionProvider({ assignments: asignaciones }),
    logger,
    botId: 'prueba',
  });
  manager.registerRoles(roles);
  return manager;
}

describe('comandos protegidos por permisos', () => {
  it('ejecuta el handler cuando el usuario tiene el permiso', async () => {
    const execute = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(defineCommand({ name: 'ban', data: builder('ban'), permissions: ['moderation.ban'], execute }));
    const dispatcher = createCommandDispatcher({
      registry,
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon(
        [defineRole({ id: 'mod', permissions: ['moderation.ban'] })],
        [{ userId: 'usuario-prueba', roles: ['mod'] }],
      ),
    });

    const resultado = await dispatcher.handle(fakeChatInput({ commandName: 'ban' }));
    expect(resultado).toBe('executed');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('deniega sin ejecutar el handler cuando falta el permiso', async () => {
    const execute = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(defineCommand({ name: 'ban', data: builder('ban'), permissions: ['moderation.ban'], execute }));
    const dispatcher = createCommandDispatcher({
      registry,
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon([defineRole({ id: 'mod', permissions: ['moderation.ban'] })], []),
    });
    const inter = fakeChatInput({ commandName: 'ban' });

    const resultado = await dispatcher.handle(inter);
    expect(resultado).toBe('denied');
    expect(execute).not.toHaveBeenCalled();
    // Respuesta efímera genérica: no revela el permiso exigido.
    expect(inter.reply).toHaveBeenCalledWith({ content: expect.not.stringContaining('moderation'), ephemeral: true });
  });

  it('admite mensaje de denegación configurable sin filtrar permisos', async () => {
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'ban',
        data: builder('ban'),
        permissions: ['moderation.ban'],
        denialMessage: 'Esta función es para el equipo de moderación.',
        execute: () => undefined,
      }),
    );
    const dispatcher = createCommandDispatcher({
      registry,
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon([defineRole({ id: 'mod', permissions: ['moderation.ban'] })], []),
    });
    const inter = fakeChatInput({ commandName: 'ban' });

    await dispatcher.handle(inter);
    expect(inter.reply).toHaveBeenCalledWith({ content: 'Esta función es para el equipo de moderación.', ephemeral: true });
  });

  it('deniega (fail-closed) si el comando exige permisos y no hay autorizador', async () => {
    const execute = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(defineCommand({ name: 'ban', data: builder('ban'), permissions: ['moderation.ban'], execute }));
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'prueba' });

    const resultado = await dispatcher.handle(fakeChatInput({ commandName: 'ban' }));
    expect(resultado).toBe('denied');
    expect(execute).not.toHaveBeenCalled();
  });

  it('deniega cuando el proveedor de permisos falla', async () => {
    const execute = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(defineCommand({ name: 'ban', data: builder('ban'), permissions: ['moderation.ban'], execute }));
    const roto = createPermissionManager({
      provider: {
        getGrants: async (): Promise<never[]> => {
          throw new Error('bd caída');
        },
      },
      logger,
      botId: 'prueba',
    });
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'prueba', authorizer: roto });

    const resultado = await dispatcher.handle(fakeChatInput({ commandName: 'ban' }));
    expect(resultado).toBe('denied');
    expect(execute).not.toHaveBeenCalled();
  });

  it('acepta permisos nativos de Discord del miembro', async () => {
    const execute = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({ name: 'ban', data: builder('ban'), permissions: { any: ['moderation.ban', 'discord.BanMembers'] }, execute }),
    );
    const dispatcher = createCommandDispatcher({
      registry,
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon([], []),
    });
    const inter = fakeChatInput({
      commandName: 'ban',
      memberPermissions: { toArray: () => ['BanMembers'] },
    });

    const resultado = await dispatcher.handle(inter);
    expect(resultado).toBe('executed');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('aplica políticas personalizadas además de los permisos', async () => {
    const execute = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'ban',
        data: builder('ban'),
        permissions: ['moderation.ban'],
        policy: async () => ({ allowed: false, reason: 'fuera de horario' }),
        execute,
      }),
    );
    const dispatcher = createCommandDispatcher({
      registry,
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon([defineRole({ id: 'mod', permissions: ['moderation.ban'] })], [
        { userId: 'usuario-prueba', roles: ['mod'] },
      ]),
    });

    const resultado = await dispatcher.handle(fakeChatInput({ commandName: 'ban' }));
    expect(resultado).toBe('denied');
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('middleware en comandos', () => {
  it('ejecuta el global y el específico alrededor del handler', async () => {
    const orden: string[] = [];
    const global = defineMiddleware({
      id: 'global',
      priority: 100,
      async execute(_c, next) {
        orden.push('global');
        await next();
      },
    });
    const especifico = defineMiddleware({
      id: 'especifico',
      async execute(_c, next) {
        orden.push('especifico');
        await next();
      },
    });
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'ping',
        data: builder('ping'),
        middleware: [especifico],
        execute: async () => {
          orden.push('handler');
        },
      }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'prueba', globalMiddleware: [global] });

    const resultado = await dispatcher.handle(fakeChatInput());
    expect(resultado).toBe('executed');
    expect(orden).toEqual(['global', 'especifico', 'handler']);
  });

  it('bloquea la ejecución cuando el middleware no continúa', async () => {
    const execute = vi.fn(async () => undefined);
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'ping',
        data: builder('ping'),
        middleware: [defineMiddleware({ id: 'corta', execute: async () => undefined })],
        execute,
      }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'prueba' });

    const resultado = await dispatcher.handle(fakeChatInput());
    expect(resultado).toBe('blocked');
    expect(execute).not.toHaveBeenCalled();
  });

  it('comparte el contexto tipado con el middleware del comando', async () => {
    let visto: CommandContext | undefined;
    const registry = createCommandRegistry();
    registry.register(
      defineCommand({
        name: 'ping',
        data: builder('ping'),
        middleware: [
          defineMiddleware({
            id: 'observa',
            async execute(contexto: CommandContext, next) {
              visto = contexto;
              await next();
            },
          }),
        ],
        execute: () => undefined,
      }),
    );
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'prueba' });
    const inter = fakeChatInput();

    await dispatcher.handle(inter);
    expect(visto?.interaction).toBe(inter);
    expect(visto?.action.source).toBe('command');
    expect(visto?.action.id).toBe('ping');
    expect(visto?.action.userId).toBe('usuario-prueba');
  });

  it('el middleware con el mismo id que uno global no se duplica', async () => {
    let veces = 0;
    const contar = defineMiddleware({
      id: 'contador',
      async execute(_c, next) {
        veces += 1;
        await next();
      },
    });
    const registry = createCommandRegistry();
    registry.register(defineCommand({ name: 'ping', data: builder('ping'), middleware: [contar], execute: () => undefined }));
    const dispatcher = createCommandDispatcher({ registry, logger, botId: 'prueba', globalMiddleware: [contar] });

    await dispatcher.handle(fakeChatInput());
    expect(veces).toBe(1);
  });
});
