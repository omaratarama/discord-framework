import { describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { createLogger, type Logger } from '@framework/logger';
import {
  createCooldownManager,
  createRateLimiter,
  createRedisLimitsStorage,
} from '@framework/limits';
import { isTcpHostOpen } from '../../../test/helpers/service-probe';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);
// Prefijos únicos por ejecución: los cooldowns viven en Redis y persisten
// entre corridas consecutivas de la suite (TTL de varios segundos).
const ejecucion = `${process.pid}-${Date.now()}`;

/** Pruebas en vivo contra Redis real (scripts Lua atómicos). */
describe.skipIf(!redisDisponible)('Límites sobre Redis real', () => {
  it('cooldown: la concurrencia no lo supera (Lua atómico)', async () => {
    const cliente = new Redis('redis://127.0.0.1:6379', { keyPrefix: `t-cd-${ejecucion}:`, lazyConnect: false, maxRetriesPerRequest: 2 });
    const storage = createRedisLimitsStorage({ client: cliente, namespace: 'limits' });
    const cooldowns = createCooldownManager({ storage, logger });
    const politica = { duration: 5_000 };
    const resultados = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        cooldowns.consume({ commandName: 'daily', userId: `usuario-${i}` }, politica),
      ),
    );
    expect(resultados.filter((r) => r.allowed)).toHaveLength(10); // usuarios distintos
    const mismos = await Promise.all(
      Array.from({ length: 10 }, () => cooldowns.consume({ commandName: 'daily', userId: 'usuario-0' }, politica)),
    );
    expect(mismos.filter((r) => r.allowed)).toHaveLength(0); // mismo usuario: bloqueado
    await cooldowns.reset({ commandName: 'daily', userId: 'usuario-0' }, politica);
    expect((await cooldowns.consume({ commandName: 'daily', userId: 'usuario-0' }, politica)).allowed).toBe(true);
    cliente.disconnect();
  });

  it('ventana fija: 20 consumos concurrentes con límite 5 dejan pasar 5', async () => {
    const cliente = new Redis('redis://127.0.0.1:6379', { keyPrefix: `t-fw-${ejecucion}:`, lazyConnect: false, maxRetriesPerRequest: 2 });
    const storage = createRedisLimitsStorage({ client: cliente, namespace: 'limits' });
    const rl = createRateLimiter({ storage, logger });
    const politica = { limit: 5, windowMs: 60_000 };
    const resultados = await Promise.all(
      Array.from({ length: 20 }, () => rl.consume({ commandName: 'tambor', userId: 'usuario-fijo' }, politica)),
    );
    expect(resultados.filter((r) => r.allowed)).toHaveLength(5);
    cliente.disconnect();
  });

  it('cubo de fichas: ráfaga y espera hasta la siguiente ficha', async () => {
    const cliente = new Redis('redis://127.0.0.1:6379', { keyPrefix: `t-tb-${ejecucion}:`, lazyConnect: false, maxRetriesPerRequest: 2 });
    const storage = createRedisLimitsStorage({ client: cliente, namespace: 'limits' });
    const rl = createRateLimiter({ storage, logger });
    const politica = { limit: 3, windowMs: 3_000, algorithm: 'token-bucket' as const };
    for (let i = 0; i < 3; i += 1) {
      expect((await rl.consume({ commandName: 'cubo', userId: 'u' }, politica)).allowed).toBe(true);
    }
    const denegada = await rl.consume({ commandName: 'cubo', userId: 'u' }, politica);
    expect(denegada.allowed).toBe(false);
    expect(denegada.resetMs).toBeGreaterThan(0);
    cliente.disconnect();
  });

  it('aislamiento por prefijo: dos clientes (bots) no comparten límites', async () => {
    // El keyPrefix de ioredis NO se aplica a las KEYS de EVAL: el aislamiento
    // entre bots recae en el espacio de nombres del almacenamiento.
    const a = new Redis('redis://127.0.0.1:6379', { lazyConnect: false, maxRetriesPerRequest: 2 });
    const b = new Redis('redis://127.0.0.1:6379', { lazyConnect: false, maxRetriesPerRequest: 2 });
    const rlA = createRateLimiter({ storage: createRedisLimitsStorage({ client: a, namespace: `t-iso-a-${ejecucion}:limits` }), logger });
    const rlB = createRateLimiter({ storage: createRedisLimitsStorage({ client: b, namespace: `t-iso-b-${ejecucion}:limits` }), logger });
    const politica = { limit: 1, windowMs: 30_000 };
    await rlA.consume({ commandName: 'x', userId: 'u' }, politica);
    expect((await rlA.consume({ commandName: 'x', userId: 'u' }, politica)).allowed).toBe(false);
    expect((await rlB.consume({ commandName: 'x', userId: 'u' }, politica)).allowed).toBe(true);
    a.disconnect();
    b.disconnect();
  });

  it('el fallo de Redis aplica la política configurada (deny por defecto)', async () => {
    const cliente = new Redis('redis://127.0.0.1:9999', {
      keyPrefix: `t-muerto-${ejecucion}:`,
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
      enableOfflineQueue: false,
    });
    const storage = createRedisLimitsStorage({ client: cliente, namespace: 'limits' });
    const rl = createRateLimiter({ storage, logger });
    const resultado = await rl.consume({ commandName: 'x', userId: 'u' }, { limit: 5, windowMs: 1_000 });
    expect(resultado.allowed).toBe(false);
    expect(resultado.degraded).toBe(true);
    cliente.disconnect();
  });
});

if (!redisDisponible) {
  console.warn('[pruebas] Redis no disponible: las pruebas en vivo de límites quedan PENDIENTES.');
}
