import { describe, expect, it, vi } from 'vitest';
import {
  buildCustomId,
  createInteractionRouter,
  defineButtonHandler,
  defineModalHandler,
} from '@framework/interactions';
import { defineMiddleware, type ActionContext } from '@framework/middleware';
import {
  createMemoryPermissionProvider,
  createPermissionManager,
  defineRole,
  type Authorizer,
} from '@framework/permissions';
import { createLogger, type Logger } from '@framework/logger';
import { fakeButton, fakeModal } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const ID_BOTON = buildCustomId({ namespace: 'ping', name: 'refrescar' });
const ID_MODAL = buildCustomId({ namespace: 'saludo', name: 'formulario' });

function autorizadorCon(asignaciones: Parameters<typeof createMemoryPermissionProvider>[0]['assignments']): Authorizer {
  const manager = createPermissionManager({
    provider: createMemoryPermissionProvider({ assignments: asignaciones }),
    logger,
    botId: 'prueba',
  });
  manager.registerRoles([defineRole({ id: 'miembro', permissions: ['saludo.usar'] })]);
  return manager;
}

describe('handlers de interacción protegidos', () => {
  it('deniega el botón sin ejecutar el handler cuando falta el permiso', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon([]),
    });
    router.register(defineButtonHandler({ customId: ID_BOTON, permissions: ['saludo.usar'], handle }));
    const inter = fakeButton();

    const resultado = await router.handle(inter);
    expect(resultado).toBe('denied');
    expect(handle).not.toHaveBeenCalled();
    expect(inter.reply).toHaveBeenCalledWith({
      content: expect.not.stringContaining('saludo.usar'),
      ephemeral: true,
    });
  });

  it('ejecuta el handler cuando el rol concede el permiso', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon([{ userId: 'usuario-prueba', roles: ['miembro'] }]),
    });
    router.register(defineButtonHandler({ customId: ID_BOTON, permissions: ['saludo.usar'], handle }));

    const resultado = await router.handle(fakeButton());
    expect(resultado).toBe('handled');
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('los permisos nativos del miembro autorizan handlers con discord.*', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, botId: 'prueba', authorizer: autorizadorCon([]) });
    router.register(
      defineButtonHandler({ customId: ID_BOTON, permissions: { any: ['discord.ManageGuild', 'saludo.usar'] }, handle }),
    );
    const inter = fakeButton({ memberPermissions: { toArray: () => ['ManageGuild'] } });

    expect(await router.handle(inter)).toBe('handled');
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('deniega (fail-closed) si el handler exige permisos sin autorizador', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, botId: 'prueba' });
    router.register(defineButtonHandler({ customId: ID_BOTON, permissions: ['saludo.usar'], handle }));

    expect(await router.handle(fakeButton())).toBe('denied');
    expect(handle).not.toHaveBeenCalled();
  });

  it('aplica la política personalizada del handler', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, botId: 'prueba', authorizer: autorizadorCon([]) });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        policy: async () => ({ allowed: false, reason: 'cerrado por mantenimiento' }),
        handle,
      }),
    );

    expect(await router.handle(fakeButton())).toBe('denied');
    expect(handle).not.toHaveBeenCalled();
  });

  it('protege igualmente los envíos de modal', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({
      logger,
      botId: 'prueba',
      authorizer: autorizadorCon([]),
    });
    router.register(defineModalHandler({ customId: ID_MODAL, permissions: ['saludo.usar'], handle }));

    expect(await router.handle(fakeModal())).toBe('denied');
    expect(handle).not.toHaveBeenCalled();
  });
});

describe('middleware en interacciones', () => {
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
    const router = createInteractionRouter({ logger, botId: 'prueba', globalMiddleware: [global] });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        middleware: [especifico],
        handle: async () => {
          orden.push('handler');
        },
      }),
    );

    const resultado = await router.handle(fakeButton());
    expect(resultado).toBe('handled');
    expect(orden).toEqual(['global', 'especifico', 'handler']);
  });

  it('bloquea el handler cuando el middleware interrumpe', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, botId: 'prueba' });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        middleware: [defineMiddleware({ id: 'corta', execute: async () => undefined })],
        handle,
      }),
    );

    expect(await router.handle(fakeButton())).toBe('blocked');
    expect(handle).not.toHaveBeenCalled();
  });

  it('el middleware comparte la información de la acción', async () => {
    const acciones: string[] = [];
    const router = createInteractionRouter({
      logger,
      botId: 'prueba',
      globalMiddleware: [
        defineMiddleware({
          id: 'observa',
          async execute(contexto: ActionContext, next) {
            acciones.push(`${contexto.action.source}:${contexto.action.id}`);
            await next();
          },
        }),
      ],
    });
    router.register(defineButtonHandler({ customId: ID_BOTON, handle: () => undefined }));

    await router.handle(fakeButton());
    expect(acciones).toEqual([`button:${ID_BOTON}`]);
  });
});
