import type { PermissionGrant, PermissionQuery, RoleDefinition } from './types';

/**
 * Fuente de roles para inicialización del gestor: la implementan los
 * proveedores persistentes (p. ej. el adaptador Prisma de @framework/database).
 */
export interface RoleSource {
  listRoles(): Promise<RoleDefinition[]>;
}

/** Asignación de un rol a un usuario (con ámbito opcional de servidor). */
export interface RoleAssignmentInput {
  readonly userId: string;
  readonly roleId: string;
  readonly guildId?: string;
}

/** Concesión o denegación individual de un permiso a un usuario. */
export interface UserGrantInput {
  readonly userId: string;
  readonly permission: string;
  readonly allowed: boolean;
  readonly guildId?: string;
}

/** Clave de una concesión de usuario (sin la decisión: para revocaciones). */
export interface UserGrantKey {
  readonly userId: string;
  readonly permission: string;
  readonly guildId?: string;
}

/**
 * Contrato de persistencia de permisos. Los adaptadores de almacenamiento
 * (p. ej. `createPrismaPermissionStore` en @framework/database) lo implementan
 * y `createPersistentPermissionProvider` lo consume; la evaluación y la
 * precedencia siguen siendo responsabilidad exclusiva del gestor/evaluador.
 */
export interface PermissionStore {
  listRoles(): Promise<RoleDefinition[]>;
  /** Concesiones del usuario (pertenencias `role:<id>` + concesiones directas). */
  listUserGrants(query: PermissionQuery): Promise<PermissionGrant[]>;
  saveRole(role: RoleDefinition): Promise<void>;
  deleteRole(roleId: string): Promise<void>;
  saveAssignment(assignment: RoleAssignmentInput): Promise<void>;
  deleteAssignment(assignment: RoleAssignmentInput): Promise<void>;
  saveUserGrant(grant: UserGrantInput): Promise<void>;
  deleteUserGrant(grant: UserGrantKey): Promise<void>;
}
