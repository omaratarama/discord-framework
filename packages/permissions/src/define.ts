import { PermissionRegistrationError } from './errors';
import type { PermissionGrant, RoleDefinition } from './types';

/** Identificadores de permiso: 'dominio.accion' (al menos un punto); 'discord.<flag>' para los nativos. */
export const PATRON_PERMISO = /^[a-zA-Z][a-zA-Z0-9_-]*(\.[a-zA-Z0-9_-]+)+$/;

const PATRON_ROL = /^[a-z0-9][a-z0-9-]*$/;

/** Verifica que un identificador de permiso siga la convención del framework. */
export function assertPermisoValido(permission: string): void {
  if (!PATRON_PERMISO.test(permission)) {
    throw new PermissionRegistrationError(
      `El permiso '${permission}' debe tener el formato 'dominio.accion' (con al menos un punto).`,
    );
  }
}

/** Acepta un permiso como texto (concesión) o como concesión/denegación explícita. */
function normalizarPermiso(entry: string | PermissionGrant): PermissionGrant {
  if (typeof entry === 'string') {
    assertPermisoValido(entry);
    return { permission: entry, allowed: true };
  }
  assertPermisoValido(entry.permission);
  return entry;
}

/**
 * Define un rol propio del bot con validación estructural. Los permisos se
 * aceptan como texto ('moderation.ban') o como denegaciones explícitas
 * ({ permission: 'moderation.ban', allowed: false }).
 */
export function defineRole(input: {
  readonly id: string;
  readonly permissions: readonly (string | PermissionGrant)[];
  readonly inherits?: readonly string[];
  readonly priority?: number;
}): RoleDefinition {
  if (!PATRON_ROL.test(input.id)) {
    throw new PermissionRegistrationError(
      `El id del rol ('${input.id}') debe ser un slug en minúsculas (letras, números y guiones).`,
    );
  }
  if (input.priority !== undefined && !Number.isInteger(input.priority)) {
    throw new PermissionRegistrationError(`La prioridad del rol '${input.id}' debe ser un número entero.`);
  }
  for (const parentId of input.inherits ?? []) {
    if (!PATRON_ROL.test(parentId)) {
      throw new PermissionRegistrationError(`El rol heredado '${parentId}' debe ser un slug en minúsculas.`);
    }
    if (parentId === input.id) {
      throw new PermissionRegistrationError(`El rol '${input.id}' no puede heredarse de sí mismo.`);
    }
  }
  if (input.permissions.length === 0 && (input.inherits ?? []).length === 0) {
    throw new PermissionRegistrationError(
      `El rol '${input.id}' debe declarar permisos propios o heredados de otro rol.`,
    );
  }
  return {
    id: input.id,
    permissions: input.permissions.map(normalizarPermiso),
    ...(input.inherits !== undefined ? { inherits: input.inherits } : {}),
    ...(input.priority !== undefined ? { priority: input.priority } : {}),
  };
}
