import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import { PermissionEvaluator, evaluateRequirements, nombresNativos } from './evaluator';
import { PermissionRegistrationError } from './errors';
import type {
  AuthorizationDecision,
  AuthorizationRequest,
  Authorizer,
  PermissionGrant,
  PermissionProvider,
  RoleDefinition,
} from './types';
import type { RoleSource } from './store';

export interface PermissionManagerConfig {
  readonly provider: PermissionProvider;
  readonly logger: Logger;
  readonly botId: string;
  /** Fuente persistente de roles: al inicializar, sustituye a los estáticos. */
  readonly roleSource?: RoleSource;
}

/**
 * Gestor de permisos de un bot: registro de roles, evaluación con la
 * precedencia documentada del evaluador y autorización con política segura.
 * Ante cualquier fallo del proveedor o situación no resuelta, deniega.
 */
export class PermissionManager implements Authorizer {
  private readonly roles = new Map<string, RoleDefinition>();

  constructor(private readonly config: PermissionManagerConfig) {}

  /** Registra un rol; lanza si el id ya existe en el gestor. */
  registerRole(role: RoleDefinition): this {
    if (this.roles.has(role.id)) {
      throw new PermissionRegistrationError(`Ya existe un rol registrado con el id '${role.id}'.`);
    }
    this.roles.set(role.id, role);
    return this;
  }

  registerRoles(roles: readonly RoleDefinition[]): this {
    for (const role of roles) {
      this.registerRole(role);
    }
    return this;
  }

  get roleCount(): number {
    return this.roles.size;
  }

  /**
   * Carga los roles desde la fuente persistente cuando exista (sustituye a
   * los registrados estáticamente: el almacén es autoritativo). Si la fuente
   * falla, se conservan los roles estáticos y el error queda registrado.
   */
  async initialize(): Promise<void> {
    const source = this.config.roleSource;
    if (source === undefined) {
      return;
    }
    let roles: readonly RoleDefinition[];
    try {
      roles = await source.listRoles();
    } catch (error) {
      this.config.logger.error(
        `No se pudieron cargar los roles desde la fuente persistente: ${errorMessage(error)} (se conservan los estáticos)`,
      );
      return;
    }
    if (roles.length === 0) {
      this.config.logger.info('La fuente de roles no devolvió roles: se conservan los estáticos.');
      return;
    }
    this.roles.clear();
    this.registerRoles(roles);
    this.config.logger.info(`Roles cargados desde la fuente persistente: ${roles.length}.`);
  }

  /** Autoriza una solicitud: consulta al proveedor y evalúa los requisitos. */
  async authorize(request: AuthorizationRequest): Promise<AuthorizationDecision> {
    let grants: readonly PermissionGrant[];
    try {
      grants = await this.config.provider.getGrants({
        userId: request.userId,
        guildId: request.guildId,
        ...(request.discordPermissions !== undefined ? { discordPermissions: request.discordPermissions } : {}),
        ...(request.guildOwnerId !== undefined ? { guildOwnerId: request.guildOwnerId } : {}),
      });
    } catch (error) {
      this.config.logger.error(
        `El proveedor de permisos falló al consultar al usuario '${request.userId}': ${errorMessage(error)}`,
      );
      return {
        allowed: false,
        outcome: 'provider-error',
        trace: [`proveedor de permisos no disponible: ${errorMessage(error)}`],
      };
    }
    const evaluador = new PermissionEvaluator(this.roles);
    try {
      return evaluateRequirements(evaluador, grants, nombresNativos(request.discordPermissions ?? []), request.requirements);
    } catch (error) {
      this.config.logger.error(
        `No se pudieron evaluar los permisos del usuario '${request.userId}': ${errorMessage(error)}`,
      );
      return {
        allowed: false,
        outcome: 'provider-error',
        trace: [`error de evaluación: ${errorMessage(error)}`],
      };
    }
  }

  /** Comprobación de un único permiso (atajo sobre authorize). */
  check(userId: string, guildId: string | null, permission: string): Promise<AuthorizationDecision> {
    return this.authorize({ userId, guildId, requirements: { all: [permission] } });
  }
}

/** Crea un gestor de permisos para un bot. */
export function createPermissionManager(config: PermissionManagerConfig): PermissionManager {
  return new PermissionManager(config);
}
