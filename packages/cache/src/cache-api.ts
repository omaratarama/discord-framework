import { errorMessage } from '@framework/shared';
import type { Logger } from '@framework/logger';
import type { CacheService } from './cache-service';

/** Opciones de la operación cache-aside. */
export interface CachedOptions<T> {
  readonly key: string;
  /** TTL del valor en caché, en segundos. */
  readonly ttlSeconds?: number;
  /** Carga el valor desde su fuente persistente cuando no está en caché. */
  readonly load: () => Promise<T>;
}

/**
 * API tipada de caché para módulos: lecturas/escrituras con serialización
 * segura, TTL, conjuntos, espacios de nombres y cache-aside con prevención de
 * estampidas. Nunca expone enumeración de claves (KEYS/SCAN) ni borrados por
 * patrón: todas las claves pasan por el prefijo del bot, de modo que ningún
 * módulo puede leer o eliminar claves de otro bot.
 */
export interface CacheApi {
  getString(key: string): Promise<string | null>;
  setString(key: string, value: string, ttlSeconds?: number): Promise<void>;
  getJson<T>(key: string): Promise<T | null>;
  setJson<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
  expire(key: string, seconds: number): Promise<boolean>;
  ttl(key: string): Promise<number>;
  sadd(key: string, ...members: readonly string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
  srem(key: string, ...members: readonly string[]): Promise<number>;
  /** Cache-aside: lectura, carga y relleno con single-flight por clave. */
  cached<T>(options: CachedOptions<T>): Promise<T>;
  /** Invalidación explícita de una clave. */
  invalidate(key: string): Promise<boolean>;
  /** Espacio de nombres dentro del bot (p. ej. namespace('permissions')). */
  namespace(prefix: string): CacheApi;
}

/**
 * Implementación sobre el servicio de caché del bot. Los fallos de Redis se
 * degradan (null/false) y quedan registrados: nunca comprometen la operación
 * de la fuente persistente que la llamó.
 */
class BotCacheApi implements CacheApi {
  private readonly enVuelo = new Map<string, Promise<unknown>>();

  constructor(
    private readonly service: CacheService,
    private readonly prefijo: string,
    private readonly logger: Logger,
  ) {}

  private clave(key: string): string {
    return this.prefijo === '' ? key : `${this.prefijo}:${key}`;
  }

  private async operacion<T>(nombre: string, key: string, fn: () => Promise<T>, degradado: T): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      this.logger.warn(`Redis falló en ${nombre} '${this.clave(key)}': ${errorMessage(error)}`);
      return degradado;
    }
  }

  async getString(key: string): Promise<string | null> {
    return this.operacion('get', key, () => this.service.getClient().get(this.clave(key)), null);
  }

  async setString(key: string, value: string, ttlSeconds?: number): Promise<void> {
    await this.operacion(
      'set',
      key,
      () => {
        const redis = this.service.getClient();
        return ttlSeconds !== undefined
          ? redis.set(this.clave(key), value, 'EX', ttlSeconds)
          : redis.set(this.clave(key), value);
      },
      undefined,
    );
  }

  async getJson<T>(key: string): Promise<T | null> {
    const bruto = await this.getString(key);
    if (bruto === null) {
      return null;
    }
    try {
      return JSON.parse(bruto) as T;
    } catch {
      this.logger.warn(`El valor de '${this.clave(key)}' no es JSON válido; se trata como ausente.`);
      return null;
    }
  }

  async setJson<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    await this.setString(key, JSON.stringify(value), ttlSeconds);
  }

  async del(key: string): Promise<boolean> {
    return this.operacion('del', key, async () => (await this.service.getClient().del(this.clave(key))) === 1, false);
  }

  async exists(key: string): Promise<boolean> {
    return this.operacion('exists', key, async () => (await this.service.getClient().exists(this.clave(key))) > 0, false);
  }

  async expire(key: string, seconds: number): Promise<boolean> {
    return this.operacion('expire', key, async () => await this.service.getClient().expire(this.clave(key), seconds) === 1, false);
  }

  async ttl(key: string): Promise<number> {
    return this.operacion('ttl', key, () => this.service.getClient().ttl(this.clave(key)), -2);
  }

  async sadd(key: string, ...members: readonly string[]): Promise<number> {
    return this.operacion(
      'sadd',
      key,
      () => this.service.getClient().sadd(this.clave(key), ...members),
      0,
    );
  }

  async smembers(key: string): Promise<string[]> {
    return this.operacion('smembers', key, async () => await this.service.getClient().smembers(this.clave(key)), []);
  }

  async srem(key: string, ...members: readonly string[]): Promise<number> {
    return this.operacion('srem', key, () => this.service.getClient().srem(this.clave(key), ...members), 0);
  }

  async cached<T>(options: CachedOptions<T>): Promise<T> {
    const clave = this.clave(options.key);
    const enVuelo = this.enVuelo.get(clave);
    if (enVuelo !== undefined) {
      return enVuelo as Promise<T>;
    }
    const promesa = (async (): Promise<T> => {
      const enCache = await this.getJson<T>(options.key);
      if (enCache !== null) {
        return enCache;
      }
      const valor = await options.load();
      // Relleno best-effort: un fallo de Redis no compromete el valor cargado
      // desde su fuente persistente.
      await this.setJson(options.key, valor, options.ttlSeconds);
      return valor;
    })();
    this.enVuelo.set(clave, promesa as Promise<unknown>);
    try {
      return await promesa;
    } finally {
      this.enVuelo.delete(clave);
    }
  }

  async invalidate(key: string): Promise<boolean> {
    return this.del(key);
  }

  namespace(prefix: string): CacheApi {
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(prefix)) {
      throw new Error(`El prefijo de espacio de nombres '${prefix}' solo puede contener letras, números y guiones.`);
    }
    const compuesto = this.prefijo === '' ? prefix : `${this.prefijo}:${prefix}`;
    return new BotCacheApi(this.service, compuesto, this.logger);
  }
}

/** Crea la API tipada de caché sobre el servicio de caché del bot. */
export function createCacheApi(service: CacheService, logger: Logger): CacheApi {
  return new BotCacheApi(service, '', logger);
}
