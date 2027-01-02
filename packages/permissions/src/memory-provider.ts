import { PREFIJO_ROL } from './evaluator';
import type { PermissionGrant, PermissionProvider, PermissionQuery } from './types';

/** Asignación de un usuario: roles y concesiones/denegaciones directas. */
export interface RoleAssignment {
  readonly userId: string;
  readonly roles?: readonly string[];
  readonly grants?: readonly PermissionGrant[];
  /** Ámbito opcional del servidor; sin guildId aplica a cualquier servidor. */
  readonly guildId?: string;
}

export interface MemoryPermissionProviderConfig {
  readonly assignments: readonly RoleAssignment[];
}

/**
 * Proveedor de permisos en memoria: punto de partida sin persistencia. Cuando
 * el bot conecte PostgreSQL, se sustituye por un proveedor basado en
 * repositorios con la misma interfaz, sin tocar la evaluación.
 */
export class MemoryPermissionProvider implements PermissionProvider {
  private readonly asignaciones: readonly RoleAssignment[];

  constructor(config: MemoryPermissionProviderConfig) {
    this.asignaciones = config.assignments;
  }

  async getGrants(query: PermissionQuery): Promise<readonly PermissionGrant[]> {
    const grants: PermissionGrant[] = [];
    for (const asignacion of this.asignaciones) {
      if (asignacion.userId !== query.userId) {
        continue;
      }
      if (asignacion.guildId !== undefined && asignacion.guildId !== query.guildId) {
        continue;
      }
      for (const roleId of asignacion.roles ?? []) {
        grants.push({ permission: `${PREFIJO_ROL}${roleId}`, allowed: true });
      }
      grants.push(...(asignacion.grants ?? []));
    }
    return grants;
  }
}

/** Crea un proveedor de permisos en memoria. */
export function createMemoryPermissionProvider(config: MemoryPermissionProviderConfig): MemoryPermissionProvider {
  return new MemoryPermissionProvider(config);
}
