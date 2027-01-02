import type {
  AnySelectMenuInteraction,
  BaseInteraction,
  ButtonInteraction,
  ModalSubmitInteraction,
} from 'discord.js';
import type { Logger } from '@framework/logger';
import type { Authorizer } from '@framework/permissions';
import type { MiddlewareDefinition } from '@framework/middleware';
import type { LimitsGate } from '@framework/limits';
import { parseCustomId } from './custom-id';
import { InteractionRegistrationError } from './errors';
import { createResponder } from './responder';
import {
  despacharHandler,
  notificarDesconocida,
  type ComponentInteraction,
  type InteractionObservation,
  type InteractionResult,
} from './router-dispatch';
import { contextoBase } from './router-access';
import type {
  ButtonContext,
  InteractionHandlerDefinition,
  InteractionKind,
  ModalContext,
  SelectMenuContext,
  UnknownInteractionHandler,
} from './types';

export interface InteractionRouterOptions {
  readonly logger: Logger;
  readonly botId?: string;
  /** Autorizador de permisos del bot; requerido para handlers protegidos. */
  readonly authorizer?: Authorizer;
  /** Middleware global del bot; se ejecuta antes del específico del handler. */
  readonly globalMiddleware?: readonly MiddlewareDefinition[];
  /** Compuerta de límites (cooldowns y rate limiting) del bot. */
  readonly limits?: LimitsGate;
  /** Observador de despachos (métricas, gestión centralizada de errores). */
  readonly onDispatch?: (observacion: InteractionObservation) => void;
  /** Sustituye el comportamiento por defecto ante identificadores desconocidos. */
  readonly onUnknown?: UnknownInteractionHandler;
}

/**
 * Enrutador central de interacciones de componentes (botones, menús y modales)
 * por `customId` con namespace y versión. Registra handlers y enruta cada kind
 * hacia su contexto tipado; la ejecución (autorización, middleware y errores)
 * vive en `despacharHandler`. Instancia por bot.
 */
export class InteractionRouter {
  private readonly handlers = new Map<string, InteractionHandlerDefinition>();

  constructor(private readonly options: InteractionRouterOptions) {}

  /** Registra un handler; lanza si su `kind:customId` ya existe. */
  register(definition: InteractionHandlerDefinition): this {
    const clave = this.clave(definition.kind, definition.customId);
    if (this.handlers.has(clave)) {
      throw new InteractionRegistrationError(`Ya existe un handler registrado para '${clave}'.`);
    }
    this.handlers.set(clave, definition);
    return this;
  }

  registerAll(definitions: readonly InteractionHandlerDefinition[]): this {
    for (const definition of definitions) {
      this.register(definition);
    }
    return this;
  }

  has(kind: InteractionKind, customId: string): boolean {
    return this.handlers.has(this.clave(kind, customId));
  }

  /** Retira un handler (limpieza de módulos); devuelve si existía. */
  unregister(kind: InteractionKind, customId: string): boolean {
    return this.handlers.delete(this.clave(kind, customId));
  }

  get size(): number {
    return this.handlers.size;
  }

  /** Enruta una interacción entrante; ignora los tipos no gestionados. */
  async handle(interaction: BaseInteraction): Promise<InteractionResult> {
    if (interaction.isButton()) {
      return this.rutarBoton(interaction);
    }
    if (interaction.isAnySelectMenu()) {
      return this.rutarMenu(interaction);
    }
    if (interaction.isModalSubmit()) {
      return this.rutarModal(interaction);
    }
    return 'ignored';
  }

  private async rutarBoton(interaction: ButtonInteraction): Promise<InteractionResult> {
    const inicio = Date.now();
    const observacion = this.observar(inicio);
    const definition = this.handlers.get(this.clave('button', interaction.customId));
    if (definition === undefined || definition.kind !== 'button') {
      return notificarDesconocida('button', interaction, this.options.logger, this.options.onUnknown);
    }
    const respond = createResponder(interaction);
    const context: ButtonContext = {
      ...contextoBase(interaction, 'button', interaction.customId, this.options.botId ?? '', this.options.logger, parseCustomId(interaction.customId), respond),
      interaction,
    };
    return despacharHandler({
      kind: 'button',
      interaction,
      customId: interaction.customId,
      logger: this.options.logger,
      authorizer: this.options.authorizer,
      globalMiddleware: this.options.globalMiddleware,
      handle: definition.handle,
      policy: definition.policy,
      permissions: definition.permissions,
      middleware: definition.middleware,
      denialMessage: definition.denialMessage,
      cooldown: definition.cooldown,
      rateLimit: definition.rateLimit,
      limits: this.options.limits,
      context,
      respond,
      ...(observacion !== undefined ? { observacion } : {}),
    });
  }

  private async rutarMenu(interaction: AnySelectMenuInteraction): Promise<InteractionResult> {
    const inicio = Date.now();
    const definition = this.handlers.get(this.clave('select', interaction.customId));
    if (definition === undefined || definition.kind !== 'select') {
      return notificarDesconocida('select', interaction, this.options.logger, this.options.onUnknown);
    }
    const respond = createResponder(interaction);
    const context: SelectMenuContext = {
      ...contextoBase(interaction, 'select', interaction.customId, this.options.botId ?? '', this.options.logger, parseCustomId(interaction.customId), respond),
      interaction,
    };
    const observacion = this.observar(inicio);
    return despacharHandler({
      kind: 'select',
      interaction,
      customId: interaction.customId,
      logger: this.options.logger,
      authorizer: this.options.authorizer,
      globalMiddleware: this.options.globalMiddleware,
      handle: definition.handle,
      policy: definition.policy,
      permissions: definition.permissions,
      middleware: definition.middleware,
      denialMessage: definition.denialMessage,
      cooldown: definition.cooldown,
      rateLimit: definition.rateLimit,
      limits: this.options.limits,
      context,
      respond,
      ...(observacion !== undefined ? { observacion } : {}),
    });
  }

  private async rutarModal(interaction: ModalSubmitInteraction): Promise<InteractionResult> {
    const inicio = Date.now();
    const definition = this.handlers.get(this.clave('modal', interaction.customId));
    if (definition === undefined || definition.kind !== 'modal') {
      return notificarDesconocida('modal', interaction, this.options.logger, this.options.onUnknown);
    }
    const respond = createResponder(interaction);
    const context: ModalContext = {
      ...contextoBase(interaction, 'modal', interaction.customId, this.options.botId ?? '', this.options.logger, parseCustomId(interaction.customId), respond),
      interaction,
    };
    const observacion = this.observar(inicio);
    return despacharHandler({
      kind: 'modal',
      interaction,
      customId: interaction.customId,
      logger: this.options.logger,
      authorizer: this.options.authorizer,
      globalMiddleware: this.options.globalMiddleware,
      handle: definition.handle,
      policy: definition.policy,
      permissions: definition.permissions,
      middleware: definition.middleware,
      denialMessage: definition.denialMessage,
      cooldown: definition.cooldown,
      rateLimit: definition.rateLimit,
      limits: this.options.limits,
      context,
      respond,
      ...(observacion !== undefined ? { observacion } : {}),
    });
  }

  /** Envuelve el observador con la duración total del enrutado. */
  private observar(inicio: number): ((resultado: InteractionObservation) => void) | undefined {
    const onDispatch = this.options.onDispatch;
    if (onDispatch === undefined) {
      return undefined;
    }
    return (resultado: InteractionObservation): void => {
      onDispatch({ ...resultado, durationMs: Date.now() - inicio });
    };
  }

  private clave(kind: InteractionKind, customId: string): string {
    return `${kind}:${customId}`;
  }
}

/** Crea un enrutador de interacciones gestionado por el framework. */
export function createInteractionRouter(options: InteractionRouterOptions): InteractionRouter {
  return new InteractionRouter(options);
}

export type { ComponentInteraction };
export type { InteractionObservation, InteractionResult } from './router-dispatch';
