import { PREFIJO_ROL, type PermissionStore, type RoleDefinition } from '@framework/permissions';

/**
 * Adaptador PermissionStore en memoria para pruebas del proveedor
 * persistente sin PostgreSQL (verifica la lógica del proveedor, no el
 * almacenamiento real, que se prueba contra PostgreSQL en vivo).
 */
export function createMemoryPermissionStoreAdapter(): PermissionStore {
  const roles = new Map<string, RoleDefinition>();
  const asignaciones: { userId: string; roleId: string; guildId: string | null }[] = [];
  const concesiones: { userId: string; permission: string; allowed: boolean; guildId: string | null }[] = [];

  return {
    async listRoles(): Promise<RoleDefinition[]> {
      return [...roles.values()];
    },
    async listUserGrants(query) {
      const grants = [];
      for (const asignacion of asignaciones) {
        if (asignacion.userId !== query.userId) {
          continue;
        }
        if (asignacion.guildId !== null && asignacion.guildId !== query.guildId) {
          continue;
        }
        grants.push({ permission: `${PREFIJO_ROL}${asignacion.roleId}`, allowed: true });
      }
      for (const concesion of concesiones) {
        if (concesion.userId !== query.userId) {
          continue;
        }
        if (concesion.guildId !== null && concesion.guildId !== query.guildId) {
          continue;
        }
        grants.push({ permission: concesion.permission, allowed: concesion.allowed });
      }
      return grants;
    },
    async saveRole(role) {
      roles.set(role.id, role);
    },
    async deleteRole(roleId) {
      roles.delete(roleId);
    },
    async saveAssignment(assignment) {
      const existente = asignaciones.some(
        (a) =>
          a.userId === assignment.userId &&
          a.roleId === assignment.roleId &&
          (a.guildId ?? null) === (assignment.guildId ?? null),
      );
      if (!existente) {
        asignaciones.push({ userId: assignment.userId, roleId: assignment.roleId, guildId: assignment.guildId ?? null });
      }
    },
    async deleteAssignment(assignment) {
      const indice = asignaciones.findIndex(
        (a) =>
          a.userId === assignment.userId &&
          a.roleId === assignment.roleId &&
          (a.guildId ?? null) === (assignment.guildId ?? null),
      );
      if (indice >= 0) {
        asignaciones.splice(indice, 1);
      }
    },
    async saveUserGrant(grant) {
      const existente = concesiones.find(
        (c) =>
          c.userId === grant.userId &&
          c.permission === grant.permission &&
          (c.guildId ?? null) === (grant.guildId ?? null),
      );
      if (existente === undefined) {
        concesiones.push({
          userId: grant.userId,
          permission: grant.permission,
          allowed: grant.allowed,
          guildId: grant.guildId ?? null,
        });
      } else {
        existente.allowed = grant.allowed;
      }
    },
    async deleteUserGrant(grant) {
      const indice = concesiones.findIndex(
        (c) =>
          c.userId === grant.userId &&
          c.permission === grant.permission &&
          (c.guildId ?? null) === (grant.guildId ?? null),
      );
      if (indice >= 0) {
        concesiones.splice(indice, 1);
      }
    },
  };
}
