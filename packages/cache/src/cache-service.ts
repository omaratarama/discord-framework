import Redis from 'ioredis';
import { errorMessage, type HealthReport, type ServiceLifecycle } from '@framework/shared';
import type { CacheServiceConfig } from './types';
import { createCacheApi, type CacheApi } from './cache-api';

const TIEMPO_MAXIMO_CONEXION_MS = 10_000;

/** Conecta con un límite de tiempo para fallar rápido en el arranque. */
async function conectarConLimite(redis: Redis): Promise<void> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      redis.connect(),
      new Promise<never>((_, reject) => {
        temporizador = setTimeout(
          () => reject(new Error(`tiempo de conexión agotado (${TIEMPO_MAXIMO_CONEXION_MS} ms)`)),
          TIEMPO_MAXIMO_CONEXION_MS,
        );
      }),
    ]);
  } finally {
    if (temporizador !== undefined) {
      clearTimeout(temporizador);
    }
  }
}

/**
 * Gestiona la conexión a Redis con espacio de claves aislado por prefijo,
 * reconexiones supervisadas y cierre controlado. Las operaciones tipadas de
 * caché viven en `api()` (CacheApi); el cliente ioredis subyacente queda
 * reservado para usos avanzados que los módulos no deberían necesitar.
 */
export class CacheService implements ServiceLifecycle {
  private client: Redis | undefined;

  constructor(private readonly config: CacheServiceConfig) {
    if (config.prefix.trim() === '') {
      throw new Error("El prefijo de Redis es obligatorio (p. ej. 'bot-principal:').");
    }
  }

  async start(): Promise<void> {
    if (this.client !== undefined) {
      throw new Error('El servicio de caché ya está iniciado.');
    }
    const redis = new Redis(this.config.url, {
      keyPrefix: this.config.prefix,
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
    });
    this.registrarEventos(redis);
    this.config.logger.info(`Conectando a Redis (${this.describirUrl()})...`);
    try {
      await conectarConLimite(redis);
    } catch (error) {
      redis.disconnect();
      throw new Error(`No se pudo conectar a Redis: ${errorMessage(error)}`);
    }
    this.client = redis;
    this.config.logger.info(`Conexión a Redis establecida (prefijo '${this.config.prefix}').`);
  }

  private registrarEventos(redis: Redis): void {
    redis.on('ready', () => this.config.logger.info('Redis listo para recibir comandos.'));
    redis.on('reconnecting', (delay: number) => {
      this.config.logger.warn(`Redis se reconectará en ${delay} ms.`);
    });
    redis.on('error', (error: Error) => {
      this.config.logger.warn(`Error de Redis: ${error.message}`);
    });
    redis.on('end', () => this.config.logger.info('Conexión a Redis finalizada.'));
  }

  private describirUrl(): string {
    try {
      const parsed = new URL(this.config.url);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return '(URL no analizable)';
    }
  }

  async stop(): Promise<void> {
    const client = this.client;
    if (client === undefined) {
      throw new Error('El servicio de caché no está iniciado.');
    }
    this.client = undefined;
    try {
      await client.quit();
      this.config.logger.info('Conexión a Redis cerrada.');
    } catch (error) {
      this.config.logger.warn(`Aviso al cerrar Redis: ${errorMessage(error)}`);
      client.disconnect();
    }
  }

  async health(): Promise<HealthReport> {
    const client = this.client;
    if (client === undefined) {
      return { healthy: false, detail: 'sin conexión' };
    }
    try {
      const respuesta = await client.ping();
      return respuesta === 'PONG'
        ? { healthy: true, detail: 'PING/PONG correcto' }
        : { healthy: false, detail: `respuesta inesperada: ${respuesta}` };
    } catch (error) {
      return { healthy: false, detail: errorMessage(error) };
    }
  }

  /** Cliente ioredis con el prefijo aplicado; lanza si el servicio no está iniciado. */
  getClient(): Redis {
    if (this.client === undefined) {
      throw new Error('El servicio de caché no está iniciado.');
    }
    return this.client;
  }

  /** API tipada de caché (operaciones, TTL, conjuntos, cache-aside, namespaces). */
  api(): CacheApi {
    return createCacheApi(this, this.config.logger);
  }
}

/** Crea un servicio de caché gestionado por el framework. */
export function createCacheService(config: CacheServiceConfig): CacheService {
  return new CacheService(config);
}
