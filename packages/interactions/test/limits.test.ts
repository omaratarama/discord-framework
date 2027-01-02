import { describe, expect, it, vi } from 'vitest';
import {
  buildCustomId,
  createInteractionRouter,
  defineButtonHandler,
  defineSelectHandler,
  InteractionRegistrationError,
  type InteractionObservation,
} from '@framework/interactions';
import { createCooldownManager, createMemoryLimitsStorage, createRateLimiter } from '@framework/limits';
import { createLogger, type Logger } from '@framework/logger';
import { fakeButton, fakeSelect } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const ID_BOTON = buildCustomId({ namespace: 'tambor', name: 'golpear' });
const ID_MENU = buildCustomId({ namespace: 'menu', name: 'elegir' });

function limitadores(namespace: string) {
  const storage = createMemoryLimitsStorage({ namespace });
  return {
    cooldowns: createCooldownManager({ storage, logger }),
    rateLimiter: createRateLimiter({ storage, logger }),
  };
}

describe('define*Handler con políticas de límites', () => {
  it('valida las políticas declaradas', () => {
    expect(() =>
      defineButtonHandler({ customId: ID_BOTON, handle: () => undefined, cooldown: { duration: -1 } }),
    ).toThrow(InteractionRegistrationError);
    expect(() =>
      defineSelectHandler({ customId: ID_MENU, handle: () => undefined, rateLimit: { limit: 0, windowMs: 10 } }),
    ).toThrow(InteractionRegistrationError);
    const bueno = defineButtonHandler({
      customId: ID_BOTON,
      handle: () => undefined,
      cooldown: { duration: 5_000 },
      rateLimit: { limit: 2, windowMs: 5_000 },
    });
    expect(bueno.cooldown?.duration).toBe(5_000);
  });
});

describe('InteractionRouter con límites', () => {
  it('el cooldown del handler rechaza la segunda con restante', async () => {
    const limits = limitadores('int:cd');
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, botId: 'b', limits });
    router.register(
      defineButtonHandler({ customId: ID_BOTON, handle, cooldown: { duration: 60_000, scope: 'user' } }),
    );
    expect(await router.handle(fakeButton({ customId: ID_BOTON }))).toBe('handled');
    const inter = fakeButton({ customId: ID_BOTON });
    expect(await router.handle(inter)).toBe('limited');
    expect(handle).toHaveBeenCalledTimes(1);
    expect(inter.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true, content: expect.stringContaining('s') }),
    );
  });

  it('el rate limit del handler limita la frecuencia en ventana', async () => {
    const limits = limitadores('int:rl');
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, botId: 'b', limits });
    router.register(
      defineSelectHandler({
        customId: ID_MENU,
        handle,
        rateLimit: { limit: 2, windowMs: 10_000, scope: 'user' },
      }),
    );
    expect(await router.handle(fakeSelect({ customId: ID_MENU }))).toBe('handled');
    expect(await router.handle(fakeSelect({ customId: ID_MENU }))).toBe('handled');
    expect(await router.handle(fakeSelect({ customId: ID_MENU }))).toBe('limited');
    expect(handle).toHaveBeenCalledTimes(2);
  });

  it('el observador recibe resultado, kind y sistema limitador', async () => {
    const limits = limitadores('int:obs');
    const observaciones: InteractionObservation[] = [];
    const router = createInteractionRouter({
      logger,
      botId: 'b',
      limits,
      onDispatch: (o) => observaciones.push(o),
    });
    router.register(
      defineButtonHandler({ customId: ID_BOTON, handle: () => undefined, cooldown: { duration: 60_000 } }),
    );
    await router.handle(fakeButton({ customId: ID_BOTON }));
    await router.handle(fakeButton({ customId: ID_BOTON }));

    const limitada = observaciones.find((o) => o.result === 'limited');
    expect(limitada).toMatchObject({ kind: 'button', limitedBy: 'cooldown', customId: ID_BOTON });
    expect(limitada?.durationMs).toBeGreaterThanOrEqual(0);
    expect(observaciones.some((o) => o.result === 'handled')).toBe(true);
  });

  it('sin límites configurados en el bot, las políticas no se aplican', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, botId: 'b' });
    router.register(defineButtonHandler({ customId: ID_BOTON, handle, cooldown: { duration: 60_000 } }));
    await router.handle(fakeButton({ customId: ID_BOTON }));
    expect(await router.handle(fakeButton({ customId: ID_BOTON }))).toBe('handled');
  });
});
