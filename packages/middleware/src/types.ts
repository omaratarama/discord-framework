import type { Logger } from '@framework/logger';

/** Contexto base que toda integración (comandos, interacciones) satisface. */
export interface MiddlewareContext {
  readonly logger: Logger;
  readonly botId: string;
}

/** Origen de la acción que atraviesa el middleware. */
export type ActionSource = 'command' | 'button' | 'select' | 'modal';

/** Información de la acción en curso, disponible para middleware transversal. */
export interface ActionInfo {
  readonly source: ActionSource;
  /** Nombre del comando o customId de la interacción. */
  readonly id: string;
  readonly userId: string | null;
  /** Servidor donde ocurrió la acción; null/undefined fuera de un servidor. */
  readonly guildId?: string | null;
}

/** Contexto enriquecido: base + información de la acción. */
export interface ActionContext extends MiddlewareContext {
  readonly action: ActionInfo;
}

/**
 * Definición de un middleware. `execute` recibe el contexto y `next`; no
 * llamar a `next` interrumpe la cadena (el handler no se ejecuta). Los errores
 * se propagan de forma controlada: el middleware que no los capture los verá
 * ascender hacia el dispatcher.
 */
export interface MiddlewareDefinition<C extends MiddlewareContext = MiddlewareContext> {
  /** Identificador único dentro de la cadena (para deduplicación). */
  readonly id: string;
  /** Mayor prioridad se ejecuta antes (más externa). Por defecto 0. */
  readonly priority?: number;
  execute(context: C, next: () => Promise<void>): Promise<void>;
}
