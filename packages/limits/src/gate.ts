import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import { mensajeCooldown, mensajeRateLimit } from './policies';
import type { CooldownManager } from './cooldowns';
import type { RateLimiter } from './rate-limit';
import type { ActionDescriptor, CooldownPolicy, RateLimitPolicy } from './types';

/** Compuerta de límites de un bot: ambos gestores juntos (opcional por bot). */
export interface LimitsGate {
  readonly cooldowns: CooldownManager;
  readonly rateLimiter: RateLimiter;
}

/**
 * Comprueba y consume el rate limit de la acción. Devuelve el mensaje de
 * rechazo si se superó el límite, o null si puede continuar. Se evalúa antes
 * de la autorización: su propósito es proteger la infraestructura (incluido
 * el proveedor de permisos) de saturación, no arbitrar el acceso.
 */
export async function comprobarRateLimit(
  gate: LimitsGate,
  accion: ActionDescriptor,
  policy: RateLimitPolicy,
  logger: Logger,
): Promise<string | null> {
  const resultado = await gate.rateLimiter.consume(accion, policy);
  if (resultado.allowed) {
    return null;
  }
  logger.warn(
    `Rate limit superado para '${accion.commandName}' (usuario '${accion.userId ?? '-'}'): reintento en ${resultado.resetMs} ms.`,
  );
  return mensajeRateLimit(policy, resultado.resetMs);
}

/**
 * Comprueba y consume el cooldown de la acción. Devuelve el mensaje de
 * rechazo con el tiempo restante, o null si puede continuar. Se evalúa tras
 * la autorización: impone un intervalo de espera entre usos legítimos.
 */
export async function comprobarCooldown(
  gate: LimitsGate,
  accion: ActionDescriptor,
  policy: CooldownPolicy,
  logger: Logger,
): Promise<string | null> {
  const resultado = await gate.cooldowns.consume(accion, policy);
  if (resultado.allowed) {
    return null;
  }
  logger.debug(
    `Cooldown activo para '${accion.commandName}' (usuario '${accion.userId ?? '-'}'): ${resultado.remainingMs} ms restantes.`,
  );
  return mensajeCooldown(policy, resultado.remainingMs);
}

/** Responde un rechazo efímero; tolera que la interacción ya haya expirado. */
export async function responderLimitacion(
  respond: { ephemeralReply(message: string): Promise<void> },
  mensaje: string,
  logger: Logger,
): Promise<void> {
  try {
    await respond.ephemeralReply(mensaje);
  } catch (error) {
    logger.warn(`No se pudo notificar la limitación: ${errorMessage(error)}`);
  }
}
