import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import type { PermissionGrant, PermissionProvider, PermissionQuery, RoleDefinition } from './types';
import type { PermissionStore, RoleAssignmentInput, RoleSource, UserGrantInput, UserGrantKey } from './store';

/** Caché de concesiones: contrato estructural que satisface `CacheApi` de @framework/cache. */
export interface GrantsCache {
  getJson<T>(key: string): Promise<T | null>;
  setJson<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  getString(key: string): Promise<string | null>;
  setString(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<boolean>;
}

export interface PersistentPermissionProviderConfig {
  readonly store: PermissionStore;
  readonly logger: Logger;
  /** Caché opcional de concesiones (recomendado en producción). */
  readonly cache?: GrantsCache;
  /** TTL de las concesiones en caché, en segundos (por defecto 30). */
  readonly ttlSeconds?: number;
}

const CLAVE_VERSION = 'permissions:version';
const TTL_POR_DEFECTO = 30;

/**
 * Proveedor de permisos persistente: delega el almacenamiento en un
 * `PermissionStore` (p. ej. el adaptador Prisma), con caché opcional de
 * concesiones con prevención de estampidas (single-flight por usuario) e
 * invalidación por versión cuando cambian los roles. Implementa `RoleSource`
 * para que el gestor cargue los roles almacenados al arrancar.
 */
export class PersistentPermissionProvider implements PermissionProvider, RoleSource {
  private readonly ttl: number;
  private readonly enVuelo = new Map<string, Promise<readonly PermissionGrant[]>>();

  constructor(private readonly config: PersistentPermissionProviderConfig) {
    this.ttl = config.ttlSeconds ?? TTL_POR_DEFECTO;
  }

  async getGrants(query: PermissionQuery): Promise<readonly PermissionGrant[]> {
    const clave = `${query.userId}:${query.guildId ?? 'global'}`;
    const vuelo = this.enVuelo.get(clave);
    if (vuelo !== undefined) {
      return vuelo;
    }
    const promesa = this.consultar(query).finally(() => this.enVuelo.delete(clave));
    this.enVuelo.set(clave, promesa);
    return promesa;
  }

  async listRoles(): Promise<RoleDefinition[]> {
    return this.config.store.listRoles();
  }

  /** Siembra roles semilla que falten en el almacén (arranque inicial). */
  async seed(roles: readonly RoleDefinition[]): Promise<void> {
    let existentes: readonly RoleDefinition[];
    try {
      existentes = await this.listRoles();
    } catch (error) {
      throw new Error(`No se pudieron leer los roles almacenados para sembrar: ${errorMessage(error)}`);
    }
    const ids = new Set(existentes.map((rol) => rol.id));
    for (const rol of roles) {
      if (!ids.has(rol.id)) {
        await this.config.store.saveRole(rol);
        this.config.logger.info(`Rol semilla '${rol.id}' almacenado.`);
      }
    }
  }

  // Operaciones de gestión (invalidan la caché afectada).

  async saveRole(role: RoleDefinition): Promise<void> {
    await this.config.store.saveRole(role);
    await this.invalidarVersion();
  }

  async deleteRole(roleId: string): Promise<void> {
    await this.config.store.deleteRole(roleId);
    await this.invalidarVersion();
  }

  async assignRole(assignment: RoleAssignmentInput): Promise<void> {
    await this.config.store.saveAssignment(assignment);
    await this.invalidarUsuario(assignment.userId, assignment.guildId);
  }

  async revokeRole(assignment: RoleAssignmentInput): Promise<void> {
    await this.config.store.deleteAssignment(assignment);
    await this.invalidarUsuario(assignment.userId, assignment.guildId);
  }

  async grantUser(grant: UserGrantInput): Promise<void> {
    await this.config.store.saveUserGrant(grant);
    await this.invalidarUsuario(grant.userId, grant.guildId);
  }

  async revokeUserGrant(grant: UserGrantKey): Promise<void> {
    await this.config.store.deleteUserGrant(grant);
    await this.invalidarUsuario(grant.userId, grant.guildId);
  }

  private async consultar(query: PermissionQuery): Promise<readonly PermissionGrant[]> {
    const cache = this.config.cache;
    if (cache === undefined) {
      return this.config.store.listUserGrants(query);
    }
    const version = await this.version(cache);
    const clave = this.claveUsuario(version, query.userId, query.guildId);
    try {
      const enCache = await cache.getJson<readonly PermissionGrant[]>(clave);
      if (enCache !== null) {
        return enCache;
      }
    } catch (error) {
      this.config.logger.warn(`Lectura de caché de permisos fallida: ${errorMessage(error)}`);
    }
    const grants = await this.config.store.listUserGrants(query);
    try {
      await cache.setJson(clave, grants, this.ttl);
    } catch (error) {
      this.config.logger.warn(`Escritura de caché de permisos fallida: ${errorMessage(error)}`);
    }
    return grants;
  }

  private async version(cache: GrantsCache): Promise<string> {
    try {
      return (await cache.getString(CLAVE_VERSION)) ?? '0';
    } catch (error) {
      this.config.logger.warn(`Lectura de versión de permisos fallida: ${errorMessage(error)}`);
      return '0';
    }
  }

  private claveUsuario(version: string, userId: string, guildId: string | null | undefined): string {
    return `permissions:grants:v${version}:${userId}:${guildId ?? 'global'}`;
  }

  /** Cambios de roles: nueva versión; las claves antiguas quedan huérfanas hasta su TTL. */
  private async invalidarVersion(): Promise<void> {
    const cache = this.config.cache;
    if (cache === undefined) {
      return;
    }
    try {
      await cache.setString(CLAVE_VERSION, String(Date.now()));
    } catch (error) {
      this.config.logger.warn(`Invalidación de caché de permisos fallida: ${errorMessage(error)}`);
    }
  }

  private async invalidarUsuario(userId: string, guildId: string | null | undefined): Promise<void> {
    const cache = this.config.cache;
    if (cache === undefined) {
      return;
    }
    try {
      const version = await this.version(cache);
      await cache.del(this.claveUsuario(version, userId, guildId));
    } catch (error) {
      this.config.logger.warn(`Invalidación de caché de permisos fallida: ${errorMessage(error)}`);
    }
  }
}

/** Crea el proveedor persistente sobre un almacén de permisos. */
export function createPersistentPermissionProvider(
  config: PersistentPermissionProviderConfig,
): PersistentPermissionProvider {
  return new PersistentPermissionProvider(config);
}
