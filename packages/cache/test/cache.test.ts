import { describe, expect, it } from 'vitest';
import { createCacheService } from '@framework/cache';
import { createLogger, type Logger } from '@framework/logger';
import { isTcpHostOpen } from '../../../test/helpers/service-probe';

const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);
const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

describe('CacheService', () => {
  it('rechaza un prefijo vacío', () => {
    expect(() => createCacheService({ url: 'redis://localhost:6379', prefix: '   ', logger })).toThrow('prefijo');
  });

  it('getClient lanza si el servicio no está iniciado', () => {
    const cache = createCacheService({ url: 'redis://localhost:6379', prefix: 'prueba:', logger });
    expect(() => cache.getClient()).toThrow('no está iniciado');
  });
});

describe.skipIf(!redisDisponible)('CacheService con Redis real (requiere servicio en 127.0.0.1:6379)', () => {
  it('conecta, responde al ping y cierra limpiamente', async () => {
    const cache = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'framework-test:', logger });
    await cache.start();
    const salud = await cache.health();
    expect(salud.healthy).toBe(true);
    expect(salud.detail).toContain('PONG');

    const cliente = cache.getClient();
    await cliente.set('clave', 'valor');
    expect(await cliente.get('clave')).toBe('valor');

    await cache.stop();
    expect((await cache.health()).healthy).toBe(false);
  });

  it('aísla las claves de cada bot mediante el prefijo', async () => {
    const botA = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'iso-a:', logger });
    const botB = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'iso-b:', logger });
    await botA.start();
    await botB.start();

    await botA.getClient().set('misma-clave', 'valor-de-a');
    expect(await botB.getClient().get('misma-clave')).toBeNull();

    await botA.stop();
    await botB.stop();
  });
});

if (!redisDisponible) {
  console.warn('[pruebas] Redis no está disponible en 127.0.0.1:6379: las pruebas en vivo de caché quedan PENDIENTES.');
}
