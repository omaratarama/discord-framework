import { describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { createLogger, type Logger } from '@framework/logger';
import { createScheduler, defineTask } from '@framework/scheduler';
import { isTcpHostOpen } from '../../../test/helpers/service-probe';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);

/**
 * Cerrojo distribuido sobre Redis (SET NX PX vía Lua): dos instancias del
 * planificador con la misma tarea y la misma fecha programada no ejecutan
 * dos veces la misma corrida.
 */
describe.skipIf(!redisDisponible)('Coordinación distribuida con Redis real', () => {
  it('una fecha programada compartida la ejecuta una sola instancia', async () => {
    const redis = new Redis('redis://127.0.0.1:6379', { lazyConnect: false, maxRetriesPerRequest: 2 });
    const LUA_CERROJO = `
local ok = redis.call('SET', KEYS[1], '1', 'EX', ARGV[1], 'NX')
if ok then return 1 else return 0 end`;
    const cerrojo = {
      tryAcquire: async (key: string, ttlMs: number): Promise<boolean> => {
        const segundos = Math.max(1, Math.ceil(ttlMs / 1000));
        return Number(await redis.eval(LUA_CERROJO, 1, key, segundos)) === 1;
      },
    };

    const ejecuciones: string[] = [];
    const fecha = new Date(Date.now() + 120);
    const tarea = () =>
      defineTask({
        id: 'coordinada',
        schedule: { at: fecha },
        execute: ({ botId }) => {
          ejecuciones.push(botId);
        },
      });

    const instancias = ['instancia-a', 'instancia-b'].map((botId) =>
      createScheduler({ logger, botId, coordination: cerrojo, lockTtlMs: 30_000 }),
    );
    for (const scheduler of instancias) {
      scheduler.register(tarea());
    }
    await Promise.all(instancias.map((scheduler) => scheduler.start()));
    await new Promise((resolver) => setTimeout(resolver, 400));
    await Promise.all(instancias.map((scheduler) => scheduler.stop()));

    expect(ejecuciones).toHaveLength(1);
    redis.disconnect();
  });

  it('sin coordinación declarada, cada instancia ejecuta la suya (documento el coste)', async () => {
    const ejecuciones: string[] = [];
    const fecha = new Date(Date.now() + 100);
    const tarea = () =>
      defineTask({
        id: 'sin-coordinar',
        schedule: { at: fecha },
        execute: ({ botId }) => {
          ejecuciones.push(botId);
        },
      });
    const instancias = ['a', 'b'].map((botId) => createScheduler({ logger, botId }));
    for (const scheduler of instancias) {
      scheduler.register(tarea());
    }
    await Promise.all(instancias.map((scheduler) => scheduler.start()));
    await new Promise((resolver) => setTimeout(resolver, 350));
    await Promise.all(instancias.map((scheduler) => scheduler.stop()));
    expect(ejecuciones).toHaveLength(2); // sin cerrojo: duplicación posible (limitación documentada)
  });
});

if (!redisDisponible) {
  console.warn('[pruebas] Redis no disponible: la coordinación distribuida queda PENDIENTE.');
}
