import type { Logger } from '@framework/logger';
import type {
  PermissionGrant,
  PermissionQuery,
  PermissionStore,
  RoleAssignmentInput,
  RoleDefinition,
  UserGrantInput,
  UserGrantKey,
} from '@framework/permissions';
import { PREFIJO_ROL } from '@framework/permissions';
import { RepositoryBase } from './repository';
import type { DatabaseClient } from './types';
import type { DatabaseService } from './database-service';

/** Valor JSON de entrada compatible con la columna Json de Prisma (sin null: usa DbNull si algún día lo necesitas). */
export type FrameworkJsonInput = string | number | boolean | FrameworkJsonInput[] | { [clave: string]: FrameworkJsonInput };

/** Filas de los modelos de permisos que cada bot incluye en su schema.prisma. */
export interface FrameworkRoleRow {
  readonly id: string;
  readonly priority: number;
  readonly grants: unknown;
  readonly inherits: readonly string[];
}

export interface FrameworkRoleAssignmentRow {
  readonly id: string;
  readonly userId: string;
  readonly guildId: string | null;
  readonly roleId: string;
}

export interface FrameworkUserGrantRow {
  readonly id: string;
  readonly userId: string;
  readonly guildId: string | null;
  readonly permission: string;
  readonly allowed: boolean;
}

/**
 * Subconjunto estructural del cliente Prisma de un bot que incluye los modelos
 * de permisos del framework (`frameworkRole`, `frameworkRoleAssignment`,
 * `frameworkUserGrant`). El cliente generado de cada bot lo satisface cuando
 * copia el fragmento de esquema documentado en docs/MIGRATIONS.md.
 */
export interface PermissionModelClient {
  frameworkRole: {
    findMany(): Promise<FrameworkRoleRow[]>;
    upsert(args: {
      where: { id: string };
      create: { id: string; priority: number; grants: FrameworkJsonInput; inherits: string[] };
      update: { priority: number; grants: FrameworkJsonInput; inherits: string[] };
    }): Promise<FrameworkRoleRow>;
    delete(args: { where: { id: string } }): Promise<FrameworkRoleRow>;
  };
  frameworkRoleAssignment: {
    findMany(args: { where: { userId: string } }): Promise<FrameworkRoleAssignmentRow[]>;
    upsert(args: {
      where: { id: string };
      create: { id: string; userId: string; guildId: string | null; roleId: string };
      update: { roleId: string };
    }): Promise<FrameworkRoleAssignmentRow>;
    deleteMany(args: { where: { userId: string; roleId: string; guildId: string | null } }): Promise<unknown>;
  };
  frameworkUserGrant: {
    findMany(args: { where: { userId: string } }): Promise<FrameworkUserGrantRow[]>;
    upsert(args: {
      where: { id: string };
      create: { id: string; userId: string; guildId: string | null; permission: string; allowed: boolean };
      update: { allowed: boolean };
    }): Promise<FrameworkUserGrantRow>;
    deleteMany(args: { where: { userId: string; permission: string; guildId: string | null } }): Promise<unknown>;
  };
}

export interface PrismaPermissionStoreConfig {
  /** Servicio de base de datos del bot (ya iniciado). */
  readonly database: DatabaseService<PermissionModelClient & DatabaseClient>;
  readonly logger: Logger;
}

/** Normaliza la columna Json de concesiones a la forma del framework. */
function normalizarGrants(valor: unknown, roleId: string, logger: Logger): PermissionGrant[] {
  if (!Array.isArray(valor)) {
    logger.warn(`El rol '${roleId}' tiene concesiones corruptas en la base; se ignoran.`);
    return [];
  }
  const grants: PermissionGrant[] = [];
  for (const entrada of valor) {
    if (
      typeof entrada === 'object' &&
      entrada !== null &&
      typeof (entrada as Record<string, unknown>)['permission'] === 'string' &&
      typeof (entrada as Record<string, unknown>)['allowed'] === 'boolean'
    ) {
      const registro = entrada as { permission: string; allowed: boolean };
      grants.push({ permission: registro.permission, allowed: registro.allowed });
    } else {
      logger.warn(`El rol '${roleId}' tiene una concesión malformada en la base; se ignora.`);
    }
  }
  return grants;
}

/** Una fila de ámbito aplica a la consulta: global (null) o el mismo servidor. */
function aplica(guildIdDeLaFila: string | null, guildIdDeLaConsulta: string | null): boolean {
  return guildIdDeLaFila === null || guildIdDeLaFila === guildIdDeLaConsulta;
}

function idDeAsignacion(assignment: RoleAssignmentInput): string {
  return `${assignment.userId}:${assignment.roleId}:${assignment.guildId ?? '*'}`;
}

function idDeConcesion(grant: UserGrantInput): string {
  return `${grant.userId}:${grant.permission}:${grant.guildId ?? '*'}`;
}

/**
 * Almacén de permisos sobre los modelos Prisma del framework. Implementa
 * `PermissionStore` (de @framework/permissions) y hereda de `RepositoryBase`:
 * todas las operaciones usan el cliente vigente, por lo que se integran en
 * transacciones abiertas por el llamador sin conexiones adicionales.
 */
export class PrismaPermissionStore
  extends RepositoryBase<PermissionModelClient & DatabaseClient>
  implements PermissionStore
{
  private readonly logger: Logger;

  constructor(config: PrismaPermissionStoreConfig) {
    super(config.database);
    this.logger = config.logger;
  }

  async listRoles(): Promise<RoleDefinition[]> {
    const filas = await this.client.frameworkRole.findMany();
    return filas.map((fila) => ({
      id: fila.id,
      priority: fila.priority,
      permissions: normalizarGrants(fila.grants, fila.id, this.logger),
      ...(fila.inherits.length > 0 ? { inherits: [...fila.inherits] } : {}),
    }));
  }

  async listUserGrants(query: PermissionQuery): Promise<PermissionGrant[]> {
    const cliente = this.client;
    const asignaciones = await cliente.frameworkRoleAssignment.findMany({ where: { userId: query.userId } });
    const concesiones = await cliente.frameworkUserGrant.findMany({ where: { userId: query.userId } });
    const grants: PermissionGrant[] = [];
    for (const asignacion of asignaciones) {
      if (aplica(asignacion.guildId, query.guildId)) {
        grants.push({ permission: `${PREFIJO_ROL}${asignacion.roleId}`, allowed: true });
      }
    }
    for (const concesion of concesiones) {
      if (aplica(concesion.guildId, query.guildId)) {
        grants.push({ permission: concesion.permission, allowed: concesion.allowed });
      }
    }
    return grants;
  }

  async saveRole(role: RoleDefinition): Promise<void> {
    await this.client.frameworkRole.upsert({
      where: { id: role.id },
      create: {
        id: role.id,
        priority: role.priority ?? 0,
        grants: role.permissions.map((grant) => ({ permission: grant.permission, allowed: grant.allowed })),
        inherits: [...(role.inherits ?? [])],
      },
      update: {
        priority: role.priority ?? 0,
        grants: role.permissions.map((grant) => ({ permission: grant.permission, allowed: grant.allowed })),
        inherits: [...(role.inherits ?? [])],
      },
    });
  }

  async deleteRole(roleId: string): Promise<void> {
    await this.client.frameworkRole.delete({ where: { id: roleId } });
  }

  async saveAssignment(assignment: RoleAssignmentInput): Promise<void> {
    // Id determinista (usuario:rol:servidor): la repetición es idempotente.
    await this.client.frameworkRoleAssignment.upsert({
      where: { id: idDeAsignacion(assignment) },
      create: {
        id: idDeAsignacion(assignment),
        userId: assignment.userId,
        guildId: assignment.guildId ?? null,
        roleId: assignment.roleId,
      },
      update: { roleId: assignment.roleId },
    });
  }

  async deleteAssignment(assignment: RoleAssignmentInput): Promise<void> {
    await this.client.frameworkRoleAssignment.deleteMany({
      where: {
        userId: assignment.userId,
        roleId: assignment.roleId,
        guildId: assignment.guildId ?? null,
      },
    });
  }

  async saveUserGrant(grant: UserGrantInput): Promise<void> {
    // Id determinista (usuario:permiso:servidor): la repetición es idempotente.
    await this.client.frameworkUserGrant.upsert({
      where: { id: idDeConcesion(grant) },
      create: {
        id: idDeConcesion(grant),
        userId: grant.userId,
        guildId: grant.guildId ?? null,
        permission: grant.permission,
        allowed: grant.allowed,
      },
      update: { allowed: grant.allowed },
    });
  }

  async deleteUserGrant(grant: UserGrantKey): Promise<void> {
    await this.client.frameworkUserGrant.deleteMany({
      where: {
        userId: grant.userId,
        permission: grant.permission,
        guildId: grant.guildId ?? null,
      },
    });
  }
}

/** Crea el almacén de permisos sobre el servicio de base de datos del bot. */
export function createPrismaPermissionStore(config: PrismaPermissionStoreConfig): PrismaPermissionStore {
  return new PrismaPermissionStore(config);
}
