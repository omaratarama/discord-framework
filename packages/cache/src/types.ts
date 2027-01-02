import type { Logger } from '@framework/logger';

export interface CacheServiceConfig {
  /** URL de Redis (redis:// o rediss://). */
  readonly url: string;
  /**
   * Prefijo del espacio lógico del bot (p. ej. 'bot-principal:').
   * Obligatorio: aísla las claves de cada bot sobre una misma instancia de Redis.
   */
  readonly prefix: string;
  readonly logger: Logger;
}
