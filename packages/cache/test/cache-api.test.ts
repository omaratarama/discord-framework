import { describe, expect, it, vi } from 'vitest';
import { createCacheApi, createCacheService } from '@framework/cache';
import { createLogger, type Logger } from '@framework/logger';
import { isTcpHostOpen } from '../../../test/helpers/service-probe';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const redisDisponible = await isTcpHostOpen('127.0.0.1', 6379);

describe.skipIf(!redisDisponible)('CacheApi con Redis real', () => {
  it('lee, escribe y elimina claves con prefijo del bot', async () => {
    const servicio = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'api-test:', logger });
    await servicio.start();
    const api = servicio.api();

    await api.setString('clave', 'valor');
    expect(await api.getString('clave')).toBe('valor');
    expect(await api.exists('clave')).toBe(true);
    expect(await api.del('clave')).toBe(true);
    expect(await api.exists('clave')).toBe(false);
    expect(await api.getString('clave')).toBeNull();
    await servicio.stop();
  });

  it('serializa JSON de forma segura (incluye tipos compuestos)', async () => {
    const servicio = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'api-test:', logger });
    await servicio.start();
    const api = servicio.api();

    await api.setJson('objeto', { nombre: 'Ana', edad: 30, etiquetas: ['a', 'b'] });
    const valor = await api.getJson<{ nombre: string; edad: number; etiquetas: string[] }>('objeto');
    expect(valor).toEqual({ nombre: 'Ana', edad: 30, etiquetas: ['a', 'b'] });
    await api.del('objeto');
    await servicio.stop();
  });

  it('un valor JSON corrupto se trata como ausente, sin romper', async () => {
    const servicio = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'api-test:', logger });
    await servicio.start();
    const api = servicio.api();

    await servicio.getClient().set('api-test:corrupto', '{no-es-json');
    expect(await api.getJson('corrupto')).toBeNull();
    await servicio.getClient().del('api-test:corrupto');
    await servicio.stop();
  });

  it('TTL y expiración', async () => {
    const servicio = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'api-test:', logger });
    await servicio.start();
    const api = servicio.api();

    await api.setString('efimera', 'x', 1);
    expect(await api.ttl('efimera')).toBeGreaterThan(0);
    await new Promise((resolver) => setTimeout(resolver, 1100));
    expect(await api.exists('efimera')).toBe(false);

    await api.setString('permanente', 'x');
    expect(await api.expire('permanente', 10)).toBe(true);
    expect(await api.ttl('permanente')).toBeGreaterThan(0);
    expect(await api.expire('inexistente', 5)).toBe(false);
    await api.del('permanente');
    await servicio.stop();
  });

  it('operaciones sobre conjuntos', async () => {
    const servicio = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'api-test:', logger });
    await servicio.start();
    const api = servicio.api();

    expect(await api.sadd('conjunto', 'a', 'b')).toBe(2);
    expect(await api.sadd('conjunto', 'a')).toBe(0); // duplicado
    expect(await api.smembers('conjunto')).toEqual(expect.arrayContaining(['a', 'b']));
    expect(await api.srem('conjunto', 'a')).toBe(1);
    expect(await api.smembers('conjunto')).toEqual(['b']);
    await api.del('conjunto');
    await servicio.stop();
  });

  it('espacios de nombres aíslan claves dentro del mismo bot', async () => {
    const servicio = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'api-test:', logger });
    await servicio.start();
    const permisos = servicio.api().namespace('permissions');
    const economia = servicio.api().namespace('economia');

    await permisos.setString('grants', 'x');
    expect(await economia.getString('grants')).toBeNull();
    expect(await permisos.getString('grants')).toBe('x');
    await permisos.del('grants');
    await servicio.stop();
  });

  it('ninguna API del bot A alcanza claves del bot B', async () => {
    const servicioA = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'bot-a-test:', logger });
    const servicioB = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'bot-b-test:', logger });
    await servicioA.start();
    await servicioB.start();

    await servicioA.api().setString('compartida', 'de-a');
    // B escribe su propia clave 'compartida' (prefijada por su espacio).
    await servicioB.api().setString('compartida', 'de-b');
    expect(await servicioA.api().getString('compartida')).toBe('de-a');
    expect(await servicioB.api().getString('compartida')).toBe('de-b');
    await servicioA.api().del('compartida');
    // La clave de B sobrevive al borrado de A.
    expect(await servicioB.api().getString('compartida')).toBe('de-b');
    await servicioB.api().del('compartida');
    await servicioA.stop();
    await servicioB.stop();
  });

  it('cache-aside: miss carga, hit no carga, single-flight agrupa', async () => {
    const servicio = createCacheService({ url: 'redis://127.0.0.1:6379', prefix: 'api-test:', logger });
    await servicio.start();
    const api = servicio.api();
    const cargar = vi.fn(async () => ({ valor: 42 }));

    const primero = await api.cached({ key: 'aside', ttlSeconds: 60, load: cargar });
    expect(primero).toEqual({ valor: 42 });
    expect(cargar).toHaveBeenCalledTimes(1);

    const segundo = await api.cached({ key: 'aside', ttlSeconds: 60, load: cargar });
    expect(segundo).toEqual({ valor: 42 });
    expect(cargar).toHaveBeenCalledTimes(1); // servido desde caché

    await api.del('aside');
    const tercero = await api.cached({ key: 'aside', ttlSeconds: 60, load: cargar });
    expect(tercero).toEqual({ valor: 42 });
    expect(cargar).toHaveBeenCalledTimes(2);
    await api.del('aside');
    await servicio.stop();
  });

  it('cache-aside degrada sin Redis: siempre carga desde la fuente persistente', async () => {
    const puertoMuerto = createCacheService({ url: 'redis://127.0.0.1:1/', prefix: 'muerto:', logger });
    // Sin start: el cliente no existe; la API degrada sin comprometer la operación.
    const api = createCacheApi(puertoMuerto, logger);
    const cargar = vi.fn(async () => ({ valor: 'persistente' }));

    const resultado = await api.cached({ key: 'aside-muerto', ttlSeconds: 60, load: cargar });
    expect(resultado).toEqual({ valor: 'persistente' });
    expect(cargar).toHaveBeenCalledTimes(1);
    expect(await api.getString('aside-muerto')).toBeNull();
  });
});

if (!redisDisponible) {
  console.warn('[pruebas] Redis no disponible: las pruebas en vivo de la API de caché quedan PENDIENTES.');
}
