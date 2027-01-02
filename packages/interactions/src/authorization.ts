import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import { normalizeRequirements } from '@framework/permissions';
import type {
  AuthorizationDecision,
  AuthorizationRequest,
  Authorizer,
  PermissionRequirements,
} from '@framework/permissions';

/** Datos de autorización derivables de cualquier interacción de Discord. */
export interface InteractionAuthSource {
  readonly userId: string | null;
  readonly guildId: string | null;
  readonly memberPermissions: readonly string[];
  /**
   * Propietario del servidor de la interacción, cuando es conocible: los
   * proveedores pueden reconocerlo automáticamente como autoridad nativa
   * (cero configuración). Opcional para no romper usos existentes.
   */
  readonly guildOwnerId: string | null;
}

/** Construye la solicitud de autorización desde la interacción. */
export function construirSolicitud(
  source: InteractionAuthSource,
  requirements: PermissionRequirements,
): AuthorizationRequest {
  return {
    userId: source.userId ?? '',
    guildId: source.guildId,
    requirements,
    ...(source.memberPermissions.length > 0 ? { discordPermissions: source.memberPermissions } : {}),
    ...(source.guildOwnerId !== null ? { guildOwnerId: source.guildOwnerId } : {}),
  };
}

/** Normaliza la entrada de requisitos de una definición (lista = all). */
export function requisitos(input: readonly string[] | PermissionRequirements): PermissionRequirements {
  return normalizeRequirements(input);
}

const PERMITIDO: AuthorizationDecision = { allowed: true, outcome: 'granted', trace: [] };

/**
 * Autoriza una acción: primero los permisos (denegación por defecto ante
 * fallos del proveedor o ausencia de autorizador) y después la política
 * personalizada. Devuelve la decisión explicable para auditoría.
 */
export async function autorizarAccion<C>(
  authorizer: Authorizer | undefined,
  source: InteractionAuthSource,
  permissions: PermissionRequirements | undefined,
  policy: ((context: C) => Promise<{ allowed: boolean; reason?: string }>) | undefined,
  context: C,
  logger: Logger,
  actionId: string,
): Promise<AuthorizationDecision> {
  if (permissions === undefined && policy === undefined) {
    return PERMITIDO;
  }
  if (permissions !== undefined) {
    if (authorizer === undefined) {
      logger.error(`'${actionId}' exige permisos pero el bot no configuró permissions: se deniega por defecto.`);
      return { allowed: false, outcome: 'provider-error', trace: ['sin autorizador configurado'] };
    }
    try {
      const decision = await authorizer.authorize(construirSolicitud(source, permissions));
      if (!decision.allowed) {
        return decision;
      }
    } catch (error) {
      logger.error(`El autorizador falló en '${actionId}': ${errorMessage(error)}`);
      return { allowed: false, outcome: 'provider-error', trace: [errorMessage(error)] };
    }
  }
  if (policy !== undefined) {
    try {
      const resultado = await policy(context);
      if (!resultado.allowed) {
        return {
          allowed: false,
          outcome: 'policy-denied',
          trace: [`política personalizada: ${resultado.reason ?? 'sin motivo'}`],
        };
      }
    } catch (error) {
      logger.error(`La política personalizada de '${actionId}' falló: ${errorMessage(error)}`);
      return { allowed: false, outcome: 'policy-denied', trace: [errorMessage(error)] };
    }
  }
  return PERMITIDO;
}

/** Extrae los datos de autorización de una interacción de Discord. */
export function fuenteDeAutorizacion(interaction: {
  readonly user?: { readonly id: string } | null;
  readonly guildId: string | null;
  readonly memberPermissions?: { toArray(): string[] } | null;
  readonly guild?: { readonly ownerId?: string } | null;
}): InteractionAuthSource {
  return {
    userId: interaction.user?.id ?? null,
    guildId: interaction.guildId,
    memberPermissions: interaction.memberPermissions?.toArray() ?? [],
    guildOwnerId: interaction.guild?.ownerId ?? null,
  };
}
