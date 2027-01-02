import { PermissionRegistrationError } from './errors';
import type { AuthorizationDecision, PermissionGrant, PermissionRequirements, RoleDefinition } from './types';

/** Prefijo con el que los proveedores expresan pertenencias a roles ('role:<id>'). */
export const PREFIJO_ROL = 'role:';

/** Resolución de un permiso individual, con detalle explicable. */
interface Resolucion {
  readonly allowed: boolean;
  readonly detalle: string;
}

/**
 * Evaluador de permisos con las reglas de precedencia del framework:
 *
 * 1. Concesiones y denegaciones **directas del usuario** prevalecen sobre el
 *    resto; denegación y concesión directas simultáneas → denegación.
 * 2. Permisos **nativos de Discord** ('discord.<flag>') prevalecen sobre los
 *    derivados de roles; una denegación directa del usuario puede bloquearlos.
 * 3. Permisos **derivados de roles**: gana el rol con mayor prioridad; a igual
 *    prioridad, la denegación prevalece. Dentro de un rol, los permisos
 *    propios prevalecen sobre los heredados (los redefinen).
 * 4. Sin concesión que resuelva el permiso → **denegación por defecto**.
 */
export class PermissionEvaluator {
  private readonly cache = new Map<string, ReadonlyMap<string, PermissionGrant>>();

  constructor(private readonly roles: ReadonlyMap<string, RoleDefinition>) {}

  /** Permisos efectivos de un rol: heredados primero, propios después (los redefinen). */
  private permisosEfectivos(roleId: string, visitando: ReadonlySet<string>): ReadonlyMap<string, PermissionGrant> {
    const enCache = this.cache.get(roleId);
    if (enCache !== undefined) {
      return enCache;
    }
    if (visitando.has(roleId)) {
      throw new PermissionRegistrationError(`Herencia circular de roles detectada al expandir '${roleId}'.`);
    }
    const definition = this.roles.get(roleId);
    if (definition === undefined) {
      throw new PermissionRegistrationError(`El rol '${roleId}' no está registrado en el gestor de permisos.`);
    }
    const acumulados = new Map<string, PermissionGrant>();
    const ahoraVisitando = new Set(visitando);
    ahoraVisitando.add(roleId);
    for (const parentId of definition.inherits ?? []) {
      for (const grant of this.permisosEfectivos(parentId, ahoraVisitando).values()) {
        acumulados.set(grant.permission, grant);
      }
    }
    for (const grant of definition.permissions) {
      acumulados.set(grant.permission, grant);
    }
    this.cache.set(roleId, acumulados);
    return acumulados;
  }

  /** Resuelve un permiso individual aplicando la precedencia documentada. */
  resolver(permission: string, grants: readonly PermissionGrant[], nativos: readonly string[]): Resolucion {
    const directos = grants.filter((grant) => grant.permission === permission);
    if (directos.some((grant) => grant.allowed === false)) {
      return { allowed: false, detalle: 'denegación directa del usuario' };
    }
    const concedidoDirecto = directos.find((grant) => grant.allowed);
    if (concedidoDirecto !== undefined) {
      return { allowed: true, detalle: 'concedido directamente al usuario' };
    }
    if (nativos.includes(permission)) {
      return { allowed: true, detalle: 'concedido por Discord nativo' };
    }
    const porRol = this.resolverPorRoles(permission, grants);
    if (porRol !== undefined) {
      return porRol;
    }
    return { allowed: false, detalle: 'sin concesión (denegado por defecto)' };
  }

  private resolverPorRoles(permission: string, grants: readonly PermissionGrant[]): Resolucion | undefined {
    let mejor: Resolucion & { prioridad: number } | undefined;
    for (const grant of grants) {
      if (!grant.permission.startsWith(PREFIJO_ROL) || !grant.allowed) {
        continue;
      }
      const roleId = grant.permission.slice(PREFIJO_ROL.length);
      const definition = this.roles.get(roleId);
      if (definition === undefined) {
        continue;
      }
      const efectivo = this.permisosEfectivos(roleId, new Set()).get(permission);
      if (efectivo === undefined) {
        continue;
      }
      const prioridad = definition.priority ?? 0;
      const candidato: Resolucion & { prioridad: number } = {
        allowed: efectivo.allowed,
        detalle: `${efectivo.allowed ? 'concedido' : 'denegado'} por el rol '${roleId}' (prioridad ${prioridad})`,
        prioridad,
      };
      if (mejor === undefined || candidato.prioridad > mejor.prioridad) {
        mejor = candidato;
      } else if (candidato.prioridad === mejor.prioridad && !candidato.allowed) {
        mejor = candidato;
      }
    }
    if (mejor === undefined) {
      return undefined;
    }
    return { allowed: mejor.allowed, detalle: mejor.detalle };
  }
}

/** Evalúa los requisitos de una solicitud y produce la decisión explicable. */
export function evaluateRequirements(
  evaluator: PermissionEvaluator,
  grants: readonly PermissionGrant[],
  nativos: readonly string[],
  requirements: PermissionRequirements,
): AuthorizationDecision {
  const trace: string[] = [];
  const fallidos: string[] = [];

  const resolverPermiso = (permission: string): boolean => {
    const resolucion = evaluator.resolver(permission, grants, nativos);
    trace.push(`permiso '${permission}': ${resolucion.detalle}.`);
    return resolucion.allowed;
  };

  // AND: todos los permisos de all deben concederse; se registran los fallidos.
  for (const permission of requirements.all ?? []) {
    if (!resolverPermiso(permission)) {
      fallidos.push(permission);
    }
  }
  // OR: basta con que uno de any se conceda; los fallos individuales no bloquean.
  const any = requirements.any ?? [];
  const anyCumplido = any.length === 0 || any.some((permission) => resolverPermiso(permission));

  if (fallidos.length === 0 && anyCumplido) {
    return { allowed: true, outcome: 'granted', trace };
  }
  return { allowed: false, outcome: 'requirement-not-met', trace, deniedPermissions: fallidos };
}

/** Comprueba si la entrada de requisitos es una lista de permisos. */
function esLista(input: readonly string[] | PermissionRequirements): input is readonly string[] {
  return Array.isArray(input);
}

/** Normaliza la entrada de requisitos: una lista equivale a { all: [...] }. */
export function normalizeRequirements(input: readonly string[] | PermissionRequirements): PermissionRequirements {
  if (esLista(input)) {
    return { all: input };
  }
  const { all, any } = input;
  return { ...(all !== undefined ? { all } : {}), ...(any !== undefined ? { any } : {}) };
}

/** Nombres de permiso nativos ('discord.<flag>') a partir de los flags del miembro. */
export function nombresNativos(flags: readonly string[]): string[] {
  return flags.map((flag) => `discord.${flag}`);
}
