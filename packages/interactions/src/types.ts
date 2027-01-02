import type { AnySelectMenuInteraction, ButtonInteraction, Client, ModalSubmitInteraction } from 'discord.js';
import type { Logger } from '@framework/logger';
import type { ActionInfo, MiddlewareDefinition } from '@framework/middleware';
import type { PermissionsInput } from '@framework/permissions';
import type { CooldownPolicy, RateLimitPolicy } from '@framework/limits';
import type { ParsedCustomId } from './custom-id';
import type { Responder } from './responder';

/** Kinds de interacción gestionados por el router. */
export type InteractionKind = 'button' | 'select' | 'modal';

/** Contexto base entregado a todo handler de interacción. */
interface BaseInteractionContext {
  readonly client: Client;
  readonly logger: Logger;
  readonly botId: string;
  readonly parsed: ParsedCustomId | null;
  readonly respond: Responder;
  /** Información de la acción, disponible para middleware transversal. */
  readonly action: ActionInfo;
}

/** Contexto de un handler de botón. */
export interface ButtonContext extends BaseInteractionContext {
  readonly interaction: ButtonInteraction;
}

/** Contexto de un handler de menú de selección (cualquier tipo de select). */
export interface SelectMenuContext extends BaseInteractionContext {
  readonly interaction: AnySelectMenuInteraction;
}

/** Contexto de un handler de envío de modal. */
export interface ModalContext extends BaseInteractionContext {
  readonly interaction: ModalSubmitInteraction;
}

/** Handler de botón. */
export type ButtonHandler = (context: ButtonContext) => void | Promise<void>;

/** Handler de menú de selección. */
export type SelectMenuHandler = (context: SelectMenuContext) => void | Promise<void>;

/** Handler de modal. */
export type ModalHandler = (context: ModalContext) => void | Promise<void>;

/** Política de acceso personalizada de un handler. */
export type HandlerPolicy<C> = (context: C) => Promise<{ allowed: boolean; reason?: string }>;

/** Campos de acceso y ejecución comunes a los handlers de interacción. */
export interface HandlerAccessOptions<C> {
  /** Requisitos de permisos: lista (AND de todos) o { all, any }. */
  readonly permissions?: PermissionsInput;
  /** Política personalizada; se evalúa además de los permisos. */
  readonly policy?: HandlerPolicy<C>;
  /** Middleware específico; se añade tras el global del bot. */
  readonly middleware?: readonly MiddlewareDefinition[];
  /** Mensaje de denegación configurable; nunca revela los permisos exigidos. */
  readonly denialMessage?: string;
  /** Cooldown del handler: intervalo de espera por uso. */
  readonly cooldown?: CooldownPolicy;
  /** Rate limiting del handler: frecuencia máxima en ventana. */
  readonly rateLimit?: RateLimitPolicy;
}

/** Definición de un handler de interacción, construida con `define*Handler`. */
export type InteractionHandlerDefinition =
  | ({ readonly kind: 'button'; readonly customId: string; readonly handle: ButtonHandler } & HandlerAccessOptions<ButtonContext>)
  | ({ readonly kind: 'select'; readonly customId: string; readonly handle: SelectMenuHandler } & HandlerAccessOptions<SelectMenuContext>)
  | ({ readonly kind: 'modal'; readonly customId: string; readonly handle: ModalHandler } & HandlerAccessOptions<ModalContext>);

/** Manejador opcional para interacciones con identificadores desconocidos. */
export type UnknownInteractionHandler = (info: {
  readonly kind: InteractionKind;
  readonly customId: string;
  readonly respond: Responder;
  readonly logger: Logger;
}) => void | Promise<void>;
