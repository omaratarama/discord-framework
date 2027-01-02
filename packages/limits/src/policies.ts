import { LimitsConfigError } from './errors';
import type { CooldownPolicy, LimitScope, RateLimitPolicy } from './types';

const PATRON_CLAVE = /^[a-z0-9][a-z0-9._:-]{0,63}$/i;

/** Valida una política de cooldown; lanza LimitsConfigError con el motivo. */
export function validarCooldownPolicy(policy: CooldownPolicy): void {
  if (!Number.isFinite(policy.duration) || policy.duration <= 0) {
    throw new LimitsConfigError(`La duración del cooldown debe ser positiva (ms); se recibió ${policy.duration}.`);
  }
  validarAlcance('cooldown', policy.scope ?? 'user', policy.key);
}

/** Valida una política de rate limiting; lanza LimitsConfigError con el motivo. */
export function validarRateLimitPolicy(policy: RateLimitPolicy): void {
  if (!Number.isFinite(policy.limit) || policy.limit < 1) {
    throw new LimitsConfigError(`El límite de usos debe ser mayor o igual a 1; se recibió ${policy.limit}.`);
  }
  if (!Number.isFinite(policy.windowMs) || policy.windowMs <= 0) {
    throw new LimitsConfigError(`La ventana de rate limiting debe ser positiva (ms); se recibió ${policy.windowMs}.`);
  }
  if (policy.burst !== undefined && policy.burst < 1) {
    throw new LimitsConfigError(`La ráfaga del cubo de fichas debe ser mayor o igual a 1; se recibió ${policy.burst}.`);
  }
  validarAlcance('rate-limit', policy.scope ?? 'user', policy.key);
}

function validarAlcance(sistema: string, scope: LimitScope, key: string | undefined): void {
  if (scope === 'custom' && (key === undefined || !PATRON_CLAVE.test(key))) {
    throw new LimitsConfigError(`El alcance 'custom' de ${sistema} exige una clave explícita válida (slug).`);
  }
  if (key !== undefined && !PATRON_CLAVE.test(key)) {
    throw new LimitsConfigError(`La clave '${key}' de ${sistema} no es un slug válido (máx. 64 caracteres).`);
  }
}

/** Duración legible para mensajes de rechazo ('45 s', '3 min 20 s', '2 h 5 min'). */
export function formatarDuracion(ms: number): string {
  const totalSegundos = Math.ceil(ms / 1000);
  if (totalSegundos < 60) {
    return `${totalSegundos} s`;
  }
  const minutos = Math.floor(totalSegundos / 60);
  if (minutos < 60) {
    const segundos = totalSegundos % 60;
    return segundos > 0 ? `${minutos} min ${segundos} s` : `${minutos} min`;
  }
  const horas = Math.floor(minutos / 60);
  const minutosRestantes = minutos % 60;
  return minutosRestantes > 0 ? `${horas} h ${minutosRestantes} min` : `${horas} h`;
}

/** Mensaje de rechazo por cooldown con el tiempo restante interpolado. */
export function mensajeCooldown(policy: CooldownPolicy, remainingMs: number): string {
  const tiempo = formatarDuracion(remainingMs);
  return (policy.message ?? 'Debes esperar {tiempo} antes de volver a usar esto.').replace('{tiempo}', tiempo);
}

/** Mensaje de rechazo por rate limit con el tiempo de reinicio interpolado. */
export function mensajeRateLimit(policy: RateLimitPolicy, resetMs: number): string {
  const tiempo = formatarDuracion(resetMs);
  return (policy.message ?? 'Demasiados usos seguidos; inténtalo de nuevo en {tiempo}.').replace('{tiempo}', tiempo);
}
