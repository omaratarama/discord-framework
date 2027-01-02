import type {
  AnySelectMenuInteraction,
  ButtonInteraction,
  ModalSubmitInteraction,
} from 'discord.js';
import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import type { Authorizer } from '@framework/permissions';
import type { PermissionsInput } from '@framework/permissions';
import type { MiddlewareDefinition } from '@framework/middleware';
import {
  comprobarCooldown,
  comprobarRateLimit,
  responderLimitacion,
  type ActionDescriptor,
  type CooldownPolicy,
  type LimitsGate,
  type RateLimitPolicy,
} from '@framework/limits';
import { autorizarAccion, fuenteDeAutorizacion, requisitos } from './authorization';
import { createResponder, type Responder } from './responder';
import { cadenaDeEjecucion, type ContextoBase } from './router-access';
import type { InteractionKind, UnknownInteractionHandler } from './types';

/** Interacción de componente gestionada por el enrutador. */
export type ComponentInteraction =
  | ButtonInteraction
  | AnySelectMenuInteraction
  | ModalSubmitInteraction;

/** Resultado del enrutamiento de una interacción de componente. */
export type InteractionResult = 'ignored' | 'handled' | 'unknown' | 'denied' | 'blocked' | 'error' | 'limited';

/** Observación de un despacho de interacción (métricas y errores). */
export interface InteractionObservation {
  readonly kind: InteractionKind;
  readonly customId: string;
  readonly result: InteractionResult;
  readonly durationMs: number;
  readonly limitedBy?: 'cooldown' | 'rate-limit';
  readonly error?: unknown;
}

/** Parámetros de la ejecución común de un handler de interacción. */
export interface DespacharParams<C extends ContextoBase> {
  readonly kind: InteractionKind;
  readonly interaction: ComponentInteraction;
  readonly customId: string;
  readonly logger: Logger;
  readonly authorizer: Authorizer | undefined;
  readonly globalMiddleware: readonly MiddlewareDefinition[] | undefined;
  readonly handle: (context: C) => void | Promise<void>;
  readonly policy: ((context: C) => Promise<{ allowed: boolean; reason?: string }>) | undefined;
  readonly permissions: PermissionsInput | undefined;
  readonly middleware: readonly MiddlewareDefinition[] | undefined;
  readonly denialMessage: string | undefined;
  readonly cooldown: CooldownPolicy | undefined;
  readonly rateLimit: RateLimitPolicy | undefined;
  readonly limits: LimitsGate | undefined;
  readonly context: C;
  readonly respond: Responder;
  readonly observacion?: (resultado: InteractionObservation) => void;
}

/**
 * Canalización de ejecución de un handler de interacción: rate limiting
 * (protege la infraestructura), autorización (permisos + política), cooldown
 * (espera entre usos legítimos), cadena de middleware y manejo de errores
 * aislado. Es una función libre sobre parámetros: no guarda estado por bot.
 */
export async function despacharHandler<C extends ContextoBase>(params: DespacharParams<C>): Promise<InteractionResult> {
  const identificador = `${params.kind}:${params.customId}`;
  const inicio = Date.now();
  const accion: ActionDescriptor = {
    commandName: params.customId,
    userId: params.interaction.user.id,
    ...(params.interaction.guildId !== null && params.interaction.guildId !== undefined
      ? { guildId: params.interaction.guildId }
      : {}),
  };
  const notificar = (result: InteractionResult, limitedBy?: 'cooldown' | 'rate-limit', error?: unknown): void => {
    params.observacion?.({
      kind: params.kind,
      customId: params.customId,
      result,
      durationMs: Date.now() - inicio,
      ...(limitedBy !== undefined ? { limitedBy } : {}),
      ...(error !== undefined ? { error } : {}),
    });
  };
  try {
    if (params.limits !== undefined && params.rateLimit !== undefined) {
      const rechazo = await comprobarRateLimit(params.limits, accion, params.rateLimit, params.logger);
      if (rechazo !== null) {
        await responderLimitacion(params.respond, rechazo, params.logger);
        notificar('limited', 'rate-limit');
        return 'limited';
      }
    }
    const decision = await autorizarAccion(
      params.authorizer,
      fuenteDeAutorizacion(params.interaction),
      params.permissions !== undefined ? requisitos(params.permissions) : undefined,
      params.policy,
      params.context,
      params.logger,
      identificador,
    );
    if (!decision.allowed) {
      registrarDenegacion(identificador, decision.outcome, decision.trace, params.logger);
      await responderDenegacion(params.denialMessage, params.respond, params.logger);
      notificar('denied');
      return 'denied';
    }
    if (params.limits !== undefined && params.cooldown !== undefined) {
      const rechazo = await comprobarCooldown(params.limits, accion, params.cooldown, params.logger);
      if (rechazo !== null) {
        await responderLimitacion(params.respond, rechazo, params.logger);
        notificar('limited', 'cooldown');
        return 'limited';
      }
    }
    const cadena = cadenaDeEjecucion(params.globalMiddleware, params.middleware);
    const ejecutado = await cadena.run(params.context, async () => {
      await params.handle(params.context);
    });
    const resultado: InteractionResult = ejecutado ? 'handled' : 'blocked';
    notificar(resultado);
    return resultado;
  } catch (error) {
    params.logger.error(`Error en el handler de interacción '${identificador}': ${errorMessage(error)}`);
    await disculparse(params.interaction, params.respond, params.logger);
    notificar('error', undefined, error);
    return 'error';
  }
}

function registrarDenegacion(
  identificador: string,
  outcome: string,
  trace: readonly string[],
  logger: Logger,
): void {
  logger.warn(`Acceso denegado a '${identificador}' (motivo: ${outcome}).`);
  if (trace.length > 0) {
    logger.debug(`Traza de autorización: ${trace.join(' | ')}`);
  }
}

async function responderDenegacion(
  denialMessage: string | undefined,
  respond: Responder,
  logger: Logger,
): Promise<void> {
  try {
    await respond.ephemeralReply(denialMessage ?? 'No tienes permiso para usar esto.');
  } catch (error) {
    logger.warn(`No se pudo notificar la denegación: ${errorMessage(error)}`);
  }
}

/** Intenta una disculpa efímera tras un error, sin fallar si la interacción ya expiró. */
async function disculparse(
  interaction: ComponentInteraction,
  respond: Responder,
  logger: Logger,
): Promise<void> {
  if (interaction.replied || interaction.deferred) {
    return;
  }
  try {
    await respond.ephemeralReply('La interacción falló inesperadamente. Vuelve a intentarlo.');
  } catch (error) {
    logger.warn(`No se pudo notificar el fallo: ${errorMessage(error)}`);
  }
}

const defaultUnknown: UnknownInteractionHandler = async ({ respond }) => {
  await respond.ephemeralReply('Este componente ya no está disponible.');
};

/** Notifica una interacción con identificador desconocido. */
export async function notificarDesconocida(
  kind: InteractionKind,
  interaction: ComponentInteraction,
  logger: Logger,
  onUnknown: UnknownInteractionHandler | undefined,
): Promise<'unknown'> {
  const customId = interaction.customId;
  logger.warn(`Interacción desconocida: '${kind}:${customId}'.`);
  const respond = createResponder(interaction);
  const handler = onUnknown ?? defaultUnknown;
  try {
    await handler({ kind, customId, respond, logger });
  } catch (error) {
    logger.warn(`No se pudo notificar la interacción desconocida '${customId}': ${errorMessage(error)}`);
  }
  return 'unknown';
}
