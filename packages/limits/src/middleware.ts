import type { ActionInfo, MiddlewareContext, MiddlewareDefinition } from '@framework/middleware';
import { mensajeCooldown, mensajeRateLimit } from './policies';
import type { CooldownManager } from './cooldowns';
import type { RateLimiter } from './rate-limit';
import type { ActionDescriptor, CooldownPolicy, RateLimitPolicy } from './types';

/**
 * Contexto que satisface el middleware de límites: la acción en curso y una
 * respuesta efímera segura (lo cumplen los contextos de comandos e
 * interacciones del framework sin acoplar este paquete a ellos).
 */
export interface LimitableContext extends MiddlewareContext {
  readonly action: ActionInfo;
  readonly respond: { ephemeralReply(message: string): Promise<void> };
}

/** Descriptor de límites derivado de la acción en curso. */
function descriptorDe(action: ActionInfo): ActionDescriptor {
  return {
    commandName: action.id,
    userId: action.userId,
    ...(action.guildId !== undefined ? { guildId: action.guildId } : {}),
  };
}

/** Notifica un rechazo efímero; nunca revela detalles internos del límite. */
async function notificar(respond: LimitableContext['respond'], mensaje: string): Promise<void> {
  try {
    await respond.ephemeralReply(mensaje);
  } catch {
    // La interacción puede haber expirado: el rechazo ya surtió efecto.
  }
}

/** Middleware de cooldown: consume el cooldown y corta la cadena si está activo. */
export function createCooldownMiddleware(creacion: {
  readonly cooldowns: CooldownManager;
  readonly policy: CooldownPolicy;
  readonly id?: string;
  readonly priority?: number;
}): MiddlewareDefinition<LimitableContext> {
  return {
    id: creacion.id ?? `cooldown:${creacion.policy.scope ?? 'user'}`,
    priority: creacion.priority ?? 100,
    async execute(context, next) {
      const resultado = await creacion.cooldowns.consume(descriptorDe(context.action), creacion.policy);
      if (!resultado.allowed) {
        await notificar(context.respond, mensajeCooldown(creacion.policy, resultado.remainingMs));
        return; // Sin next: el handler no se ejecuta.
      }
      await next();
    },
  };
}

/** Middleware de rate limiting: consume un uso y corta la cadena al superarlo. */
export function createRateLimitMiddleware(creacion: {
  readonly rateLimiter: RateLimiter;
  readonly policy: RateLimitPolicy;
  readonly id?: string;
  readonly priority?: number;
}): MiddlewareDefinition<LimitableContext> {
  return {
    id: creacion.id ?? `rate-limit:${creacion.policy.scope ?? 'user'}`,
    priority: creacion.priority ?? 100,
    async execute(context, next) {
      const resultado = await creacion.rateLimiter.consume(descriptorDe(context.action), creacion.policy);
      if (!resultado.allowed) {
        await notificar(context.respond, mensajeRateLimit(creacion.policy, resultado.resetMs));
        return; // Sin next: el handler no se ejecuta.
      }
      await next();
    },
  };
}
