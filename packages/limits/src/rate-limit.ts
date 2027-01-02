import type { Logger } from '@framework/logger';
import { LimitsStorageError } from './errors';
import { claveDeLimites } from './keys';
import { validarRateLimitPolicy } from './policies';
import type { LimitsStorage } from './storage';
import type {
  ActionDescriptor,
  RateLimitPolicy,
  RateLimitResult,
  StorageFailureAction,
} from './types';

export interface RateLimiterOptions {
  readonly storage: LimitsStorage;
  readonly logger: Logger;
  /** Política ante fallos del almacenamiento; por defecto 'deny' (fail-closed). */
  readonly onStorageFailure?: StorageFailureAction;
  /** Reloj inyectable (pruebas); por defecto Date.now. */
  readonly now?: () => number;
}

/**
 * Limitador de frecuencia por bot: ventanas fijas o cubo de fichas, con
 * alcances por usuario, servidor, acción, bucket global o clave explícita.
 * Cada comprobación y consumo es un único paso atómico (Lua en Redis, cálculo
 * síncrono en memoria): la concurrencia no puede superar el límite.
 */
export class RateLimiter {
  private readonly fallo: StorageFailureAction;
  private readonly ahora: () => number;

  constructor(private readonly options: RateLimiterOptions) {
    this.fallo = options.onStorageFailure ?? 'deny';
    this.ahora = options.now ?? Date.now;
  }

  /** Consume un uso de la política; devuelve permiso, restantes y reinicio. */
  async consume(action: ActionDescriptor, policy: RateLimitPolicy): Promise<RateLimitResult> {
    validarRateLimitPolicy(policy);
    const scope = policy.scope ?? 'user';
    const clave = claveDeLimites('rl', action, scope, policy.key);
    try {
      if (policy.algorithm === 'token-bucket') {
        return this.cubo(clave, policy);
      }
      const { count, resetMs } = await this.options.storage.consumeWindow(clave, policy.windowMs);
      return {
        allowed: count <= policy.limit,
        remaining: Math.max(0, policy.limit - count),
        resetMs,
        degraded: false,
      };
    } catch (error) {
      this.avisoFallo(clave, error);
      return this.degradado(policy);
    }
  }

  /** Reinicia el contador de la política; devuelve si existía registro. */
  async reset(action: ActionDescriptor, policy: RateLimitPolicy): Promise<boolean> {
    validarRateLimitPolicy(policy);
    const clave = claveDeLimites('rl', action, policy.scope ?? 'user', policy.key);
    try {
      return await this.options.storage.clearCooldown(clave);
    } catch (error) {
      this.avisoFallo(clave, error);
      return false;
    }
  }

  private async cubo(clave: string, policy: RateLimitPolicy): Promise<RateLimitResult> {
    // Ritmo de recarga: 'limit' fichas por cada 'windowMs'.
    const ritmo = policy.limit / policy.windowMs;
    const capacidad = policy.burst ?? policy.limit;
    const ttlMs = Math.ceil((capacidad / ritmo) * 1.5);
    const { allowed, waitMs, tokens } = await this.options.storage.consumeToken(clave, capacidad, ritmo, this.ahora(), ttlMs);
    return {
      allowed,
      remaining: Math.max(0, Math.floor(tokens)),
      resetMs: waitMs,
      degraded: false,
    };
  }

  private degradado(policy: RateLimitPolicy): RateLimitResult {
    return {
      allowed: this.fallo === 'allow',
      remaining: this.fallo === 'allow' ? policy.limit : 0,
      resetMs: 0,
      degraded: true,
    };
  }

  private avisoFallo(clave: string, error: unknown): void {
    const storageError = new LimitsStorageError(
      `El almacenamiento de rate limiting falló para '${clave}'; se aplica la política '${this.fallo}'.`,
      { cause: error },
    );
    this.options.logger.warn(storageError.message, { error });
  }
}

/** Crea un limitador de frecuencia aislado por bot. */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  return new RateLimiter(options);
}
