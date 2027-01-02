import { assertPermisoValido } from '@framework/permissions';
import type { PermissionsInput } from '@framework/permissions';
import { validarCooldownPolicy, validarRateLimitPolicy } from '@framework/limits';
import { parseCustomId } from './custom-id';
import { InteractionRegistrationError } from './errors';
import type {
  ButtonHandler,
  InteractionHandlerDefinition,
  ModalHandler,
  SelectMenuHandler,
} from './types';

/** Miembro del union correspondiente a cada kind de handler. */
type MiembroDefinicion<K extends InteractionHandlerDefinition['kind']> = Extract<
  InteractionHandlerDefinition,
  { kind: K }
>;

/**
 * Verifica que un customId siga la estrategia del framework
 * (`namespace:nombre:vN[:args]`) antes de aceptar el registro.
 */
function exigirCustomIdValido(customId: string): void {
  if (customId.trim() === '') {
    throw new InteractionRegistrationError('El customId del handler no puede estar vacío.');
  }
  if (parseCustomId(customId) === null) {
    throw new InteractionRegistrationError(
      `El customId '${customId}' no sigue el formato 'namespace:nombre:vN[:args]'; usa buildCustomId().`,
    );
  }
}

/** Comprueba si la entrada de permisos es una lista. */
function esListaDePermisos(input: PermissionsInput): input is readonly string[] {
  return Array.isArray(input);
}

/** Valida los permisos declarados por un handler en tiempo de definición. */
function exigirPermisosValidos(permissions: PermissionsInput | undefined): void {
  if (permissions === undefined) {
    return;
  }
  const lista = esListaDePermisos(permissions) ? permissions : [...(permissions.all ?? []), ...(permissions.any ?? [])];
  for (const permiso of lista) {
    try {
      assertPermisoValido(permiso);
    } catch (error) {
      throw new InteractionRegistrationError(`Permiso inválido en el handler: ${(error as Error).message}`);
    }
  }
}

/** Valida las políticas de límites declaradas por un handler. */
function exigirLimitesValidos(
  cooldown: MiembroDefinicion<'button'>['cooldown'],
  rateLimit: MiembroDefinicion<'button'>['rateLimit'],
): void {
  try {
    if (cooldown !== undefined) {
      validarCooldownPolicy(cooldown);
    }
    if (rateLimit !== undefined) {
      validarRateLimitPolicy(rateLimit);
    }
  } catch (error) {
    throw new InteractionRegistrationError(`Política de límites inválida: ${(error as Error).message}`);
  }
}

/** Define un handler de botón identificado por su customId del framework. */
export function defineButtonHandler(
  input: { customId: string; handle: ButtonHandler } & Omit<MiembroDefinicion<'button'>, 'kind' | 'customId' | 'handle'>,
): MiembroDefinicion<'button'> {
  exigirCustomIdValido(input.customId);
  exigirPermisosValidos(input.permissions);
  exigirLimitesValidos(input.cooldown, input.rateLimit);
  return {
    kind: 'button',
    customId: input.customId,
    handle: input.handle,
    ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
    ...(input.policy !== undefined ? { policy: input.policy } : {}),
    ...(input.middleware !== undefined ? { middleware: input.middleware } : {}),
    ...(input.denialMessage !== undefined ? { denialMessage: input.denialMessage } : {}),
    ...(input.cooldown !== undefined ? { cooldown: input.cooldown } : {}),
    ...(input.rateLimit !== undefined ? { rateLimit: input.rateLimit } : {}),
  };
}

/** Define un handler de menú de selección identificado por su customId. */
export function defineSelectHandler(
  input: { customId: string; handle: SelectMenuHandler } & Omit<MiembroDefinicion<'select'>, 'kind' | 'customId' | 'handle'>,
): MiembroDefinicion<'select'> {
  exigirCustomIdValido(input.customId);
  exigirPermisosValidos(input.permissions);
  exigirLimitesValidos(input.cooldown, input.rateLimit);
  return {
    kind: 'select',
    customId: input.customId,
    handle: input.handle,
    ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
    ...(input.policy !== undefined ? { policy: input.policy } : {}),
    ...(input.middleware !== undefined ? { middleware: input.middleware } : {}),
    ...(input.denialMessage !== undefined ? { denialMessage: input.denialMessage } : {}),
    ...(input.cooldown !== undefined ? { cooldown: input.cooldown } : {}),
    ...(input.rateLimit !== undefined ? { rateLimit: input.rateLimit } : {}),
  };
}

/** Define un handler de envío de modal identificado por su customId. */
export function defineModalHandler(
  input: { customId: string; handle: ModalHandler } & Omit<MiembroDefinicion<'modal'>, 'kind' | 'customId' | 'handle'>,
): MiembroDefinicion<'modal'> {
  exigirCustomIdValido(input.customId);
  exigirPermisosValidos(input.permissions);
  exigirLimitesValidos(input.cooldown, input.rateLimit);
  return {
    kind: 'modal',
    customId: input.customId,
    handle: input.handle,
    ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
    ...(input.policy !== undefined ? { policy: input.policy } : {}),
    ...(input.middleware !== undefined ? { middleware: input.middleware } : {}),
    ...(input.denialMessage !== undefined ? { denialMessage: input.denialMessage } : {}),
  };
}
