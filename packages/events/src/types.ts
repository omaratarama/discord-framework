import type { Client, ClientEvents } from 'discord.js';
import type { Logger } from '@framework/logger';

/** Nombre de cualquier evento tipado de discord.js. */
export type EventName = keyof ClientEvents;

/** Contexto entregado a cada listener tras su registro. */
export interface EventContext {
  readonly client: Client;
  readonly logger: Logger;
  readonly botId: string;
}

/**
 * Definición de un listener de evento, construida con `defineEvent`.
 * El ejecutor recibe los argumentos del evento como tupla y el contexto del
 * bot como segundo parámetro: `execute([client], { logger })`.
 */
export interface EventDefinition<N extends EventName = EventName> {
  /** Identificador único del listener dentro del bot (para deduplicación). */
  readonly id: string;
  readonly name: N;
  /** Ejecutar una sola vez (client.once) o permanentemente (client.on). */
  readonly once?: boolean;
  execute(args: ClientEvents[N], context: EventContext): void | Promise<void>;
}
