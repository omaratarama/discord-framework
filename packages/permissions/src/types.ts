/** Concesión de un permiso a un sujeto, con decisión explícita de concesión o denegación. */
export interface PermissionGrant {
  readonly permission: string;
  readonly allowed: boolean;
}

/** Definición de un rol propio del bot. */
export interface RoleDefinition {
  readonly id: string;
  /** Permisos concedidos ('dominio.accion') o denegados explícitamente por el rol. */
  readonly permissions: readonly PermissionGrant[];
  /** Roles de los que hereda permisos (transitivo). */
  readonly inherits?: readonly string[];
  /** Jerarquía configurable: mayor prioridad prevalece ante conflictos (por defecto 0). */
  readonly priority?: number;
}

/** Consulta de los permisos de un usuario en un contexto. */
export interface PermissionQuery {
  readonly userId: string;
  readonly guildId: string | null;
  /** Flags nativos de Discord del miembro; el proveedor decide cómo usarlos. */
  readonly discordPermissions?: readonly string[];
  /** Propietario del servidor; el proveedor decide cómo usarlo. */
  readonly guildOwnerId?: string;
}

/**
 * Fuente de permisos de un bot. Los proveedores devuelven las asignaciones
 * brutas del usuario (incluyendo pertenencias a roles como concesiones
 * 'role:<id>') y el evaluador aplica la precedencia del framework.
 */
export interface PermissionProvider {
  getGrants(query: PermissionQuery): Promise<readonly PermissionGrant[]>;
}

/** Requisitos de permisos con operadores AND (all) y OR (any). */
export interface PermissionRequirements {
  readonly all?: readonly string[];
  readonly any?: readonly string[];
}

/** Entrada de requisitos: lista (equivalente a all) o requisitos explícitos. */
export type PermissionsInput = readonly string[] | PermissionRequirements;

/** Solicitud de autorización evaluada por el gestor. */
export interface AuthorizationRequest {
  readonly userId: string;
  readonly guildId: string | null;
  readonly requirements: PermissionRequirements;
  /** Flags nativos de Discord del miembro (p. ej. 'Administrator'); se fusionan como 'discord.<flag>'. */
  readonly discordPermissions?: readonly string[];
  /**
   * Propietario del servidor, cuando es conocible: permite a los proveedores
   * reconocer al propietario como autoridad nativa sin configuración previa.
   */
  readonly guildOwnerId?: string;
}

/** Motivo de la decisión, para auditoría estructurada. */
export type AuthorizationOutcome =
  | 'granted'
  | 'explicit-deny'
  | 'requirement-not-met'
  | 'no-grant'
  | 'provider-error'
  | 'policy-denied';

/** Resultado explicable de una autorización. */
export interface AuthorizationDecision {
  readonly allowed: boolean;
  readonly outcome: AuthorizationOutcome;
  /** Traza legible de la resolución, para auditoría; nunca se muestra al usuario final. */
  readonly trace: readonly string[];
  /** Permisos que fallaron (solo para registros estructurados). */
  readonly deniedPermissions?: readonly string[];
}

/** Componente capaz de autorizar solicitudes (implementado por PermissionManager). */
export interface Authorizer {
  authorize(request: AuthorizationRequest): Promise<AuthorizationDecision>;
}
