import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import { LimitsStorageError } from './errors';
import { claveDeLimites } from './keys';
import { validarCooldownPolicy } from './policies';
import type { LimitsStorage } from './storage';
import type { ActionDescriptor, CooldownPolicy, CooldownResult, StorageFailureAction } from './types';

export interface CooldownManagerOptions {
  readonly storage: LimitsStorage;
  readonly logger: Logger;
  /** Política ante fallos del almacenamiento; por defecto 'deny' (no concede uso ilimitado). */
  readonly onStorageFailure?: StorageFailureAction;
}

/**
 * Gestor de cooldowns por bot: impone un intervalo de espera tras el uso,
 * con alcances por usuario, servidor, acción completa, bucket global o clave
 * explícita. La consumición es atómica en el almacenamiento, de modo que
 * solicitudes simultáneas no pueden saltarse el cooldown por carrera.
 */
export class CooldownManager {
  private readonly fallo: StorageFailureAction;

  constructor(private readonly options: CooldownManagerOptions) {
    this.fallo = options.onStorageFailure ?? 'deny';
  }

  /** Consume el cooldown si ha expirado; devuelve el resultado con el restante. */
  async consume(action: ActionDescriptor, policy: CooldownPolicy): Promise<CooldownResult> {
    validarCooldownPolicy(policy);
    const clave = claveDeLimites('cd', action, policy.scope ?? 'user', policy.key);
    try {
      const remainingMs = await this.options.storage.consumeCooldown(clave, policy.duration);
      return { allowed: remainingMs === 0, remainingMs, degraded: false };
    } catch (error) {
      this.avisoFallo(clave, error);
      return this.degradado();
    }
  }

  /** Tiempo restante del cooldown activo sin consumirlo. */
  async remaining(action: ActionDescriptor, policy: CooldownPolicy): Promise<number> {
    validarCooldownPolicy(policy);
    const clave = claveDeLimites('cd', action, policy.scope ?? 'user', policy.key);
    try {
      return await this.options.storage.peekCooldown(clave);
    } catch (error) {
      this.avisoFallo(clave, error);
      return 0;
    }
  }

  /** Reinicia el cooldown de la acción; devuelve si existía. */
  async reset(action: ActionDescriptor, policy: CooldownPolicy): Promise<boolean> {
    validarCooldownPolicy(policy);
    const clave = claveDeLimites('cd', action, policy.scope ?? 'user', policy.key);
    try {
      return await this.options.storage.clearCooldown(clave);
    } catch (error) {
      this.avisoFallo(clave, error);
      return false;
    }
  }

  /** Limpieza de registros expirados (memoria; Redis expira por TTL). */
  async clearExpired(): Promise<number> {
    try {
      return await this.options.storage.clearExpired();
    } catch (error) {
      this.options.logger.warn(`No se pudo limpiar los cooldowns expirados: ${errorMessage(error)}`);
      return 0;
    }
  }

  private degradado(): CooldownResult {
    return { allowed: this.fallo === 'allow', remainingMs: 0, degraded: true };
  }

  private avisoFallo(clave: string, error: unknown): void {
    const storageError = new LimitsStorageError(
      `El almacenamiento de cooldowns falló para '${clave}'; se aplica la política '${this.fallo}'.`,
      { cause: error },
    );
    this.options.logger.warn(storageError.message, { error });
  }
}

/** Crea un gestor de cooldowns aislado por bot. */
export function createCooldownManager(options: CooldownManagerOptions): CooldownManager {
  return new CooldownManager(options);
}
