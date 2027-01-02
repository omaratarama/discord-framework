import type {
  InteractionDeferReplyOptions,
  InteractionDeferUpdateOptions,
  InteractionReplyOptions,
  InteractionUpdateOptions,
  MessageEditOptions,
  MessagePayload,
  ModalBuilder,
} from 'discord.js';
import { InteractionStateError } from './errors';

/**
 * Subconjunto estructural de una interacción de Discord con las operaciones de
 * respuesta que gestiona el framework. Los métodos son opcionales porque cada
 * tipo de interacción (comando, botón, menú, modal) expone un subconjunto
 * distinto; el `Responder` verifica disponibilidad y estado antes de actuar.
 */
export interface RespondableInteraction {
  readonly replied: boolean;
  readonly deferred: boolean;
  reply?(options: string | InteractionReplyOptions): Promise<unknown>;
  deferReply?(options?: InteractionDeferReplyOptions): Promise<unknown>;
  editReply?(options: string | MessagePayload | MessageEditOptions): Promise<unknown>;
  followUp?(options: string | MessagePayload | InteractionReplyOptions): Promise<unknown>;
  deferUpdate?(options?: InteractionDeferUpdateOptions): Promise<unknown>;
  update?(options: string | MessagePayload | InteractionUpdateOptions): Promise<unknown>;
  showModal?(modal: ModalBuilder): Promise<unknown>;
}

/** Envoltura segura de respuestas de una interacción con control de estado. */
export interface Responder {
  /** Responde por primera vez; lanza si ya se respondió o aplazó. */
  reply(options: string | InteractionReplyOptions): Promise<void>;
  /** Aplaza la respuesta; lanza si ya se respondió o aplazó. */
  deferReply(options?: InteractionDeferReplyOptions): Promise<void>;
  /** Edita la respuesta/aplazamiento previo; lanza si no existe. */
  editReply(options: string | MessagePayload | MessageEditOptions): Promise<void>;
  /** Envía un mensaje adicional tras responder. */
  followUp(options: string | MessagePayload | InteractionReplyOptions): Promise<void>;
  /** Aplaza una actualización (botones/menús); lanza si no está disponible. */
  deferUpdate(options?: InteractionDeferUpdateOptions): Promise<void>;
  /** Actualiza el mensaje origen (botones/menús); lanza si no está disponible. */
  update(options: string | MessagePayload | InteractionUpdateOptions): Promise<void>;
  /** Muestra un modal antes de responder; lanza si ya se respondió. */
  showModal(modal: ModalBuilder): Promise<void>;
  /** Responde de forma efímera por primera vez (atajo de `reply`): texto o embeds. */
  ephemeralReply(content: string | (InteractionReplyOptions & { content?: string })): Promise<void>;
}

function yaRespondida(operacion: string): InteractionStateError {
  return new InteractionStateError(
    `'${operacion}' no puede ejecutarse: la interacción ya fue respondida o aplazada.`,
  );
}

function sinRespuestaPrevia(operacion: string): InteractionStateError {
  return new InteractionStateError(
    `'${operacion}' requiere una respuesta o aplazamiento previo (usa reply o deferReply).`,
  );
}

function noDisponible(operacion: string): InteractionStateError {
  return new InteractionStateError(`'${operacion}' no está disponible para este tipo de interacción.`);
}

/** Crea un `Responder` seguro sobre una interacción. */
export function createResponder(interaction: RespondableInteraction): Responder {
  return {
    async reply(options) {
      if (typeof interaction.reply !== 'function') {
        throw noDisponible('reply');
      }
      if (interaction.replied || interaction.deferred) {
        throw yaRespondida('reply');
      }
      await interaction.reply(options);
    },
    async deferReply(options) {
      if (typeof interaction.deferReply !== 'function') {
        throw noDisponible('deferReply');
      }
      if (interaction.replied || interaction.deferred) {
        throw yaRespondida('deferReply');
      }
      await interaction.deferReply(options);
    },
    async editReply(options) {
      if (typeof interaction.editReply !== 'function') {
        throw noDisponible('editReply');
      }
      if (!interaction.replied && !interaction.deferred) {
        throw sinRespuestaPrevia('editReply');
      }
      await interaction.editReply(options);
    },
    async followUp(options) {
      if (typeof interaction.followUp !== 'function') {
        throw noDisponible('followUp');
      }
      if (!interaction.replied && !interaction.deferred) {
        throw sinRespuestaPrevia('followUp');
      }
      await interaction.followUp(options);
    },
    async deferUpdate(options) {
      if (typeof interaction.deferUpdate !== 'function') {
        throw noDisponible('deferUpdate');
      }
      if (interaction.replied || interaction.deferred) {
        throw yaRespondida('deferUpdate');
      }
      await interaction.deferUpdate(options);
    },
    async update(options) {
      if (typeof interaction.update !== 'function') {
        throw noDisponible('update');
      }
      if (interaction.replied || interaction.deferred) {
        throw yaRespondida('update');
      }
      await interaction.update(options);
    },
    async showModal(modal) {
      if (typeof interaction.showModal !== 'function') {
        throw noDisponible('showModal');
      }
      if (interaction.replied || interaction.deferred) {
        throw new InteractionStateError(
          "'showModal' solo puede usarse antes de responder o aplazar la interacción.",
        );
      }
      await interaction.showModal(modal);
    },
    async ephemeralReply(content) {
      if (typeof interaction.reply !== 'function') {
        throw noDisponible('reply');
      }
      if (interaction.replied || interaction.deferred) {
        throw yaRespondida('reply');
      }
      const opciones = typeof content === 'string' ? { content, ephemeral: true } : { ...content, ephemeral: true };
      await interaction.reply(opciones);
    },
  };
}
