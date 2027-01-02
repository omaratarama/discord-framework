import type { Client, Interaction } from 'discord.js';
import type { Logger } from '@framework/logger';
import { createMiddlewareChain, type MiddlewareChain } from '@framework/middleware';
import type { MiddlewareDefinition, ActionInfo, ActionSource } from '@framework/middleware';
import type { ParsedCustomId } from './custom-id';
import type { Responder } from './responder';

/** Campos comunes de los contextos de interacción. */
export interface ContextoBase {
  readonly client: Client;
  readonly logger: Logger;
  readonly botId: string;
  readonly parsed: ParsedCustomId | null;
  readonly respond: Responder;
  readonly action: ActionInfo;
}

/** Construye la información de acción y el contexto base del handler. */
export function contextoBase(
  interaction: Interaction,
  source: ActionSource,
  customId: string,
  botId: string,
  logger: Logger,
  parsed: ParsedCustomId | null,
  respond: Responder,
): ContextoBase {
  return {
    client: interaction.client,
    logger,
    botId,
    parsed,
    respond,
    action: {
      source,
      id: customId,
      userId: interaction.user?.id ?? null,
      ...(interaction.guildId !== null && interaction.guildId !== undefined ? { guildId: interaction.guildId } : {}),
    },
  };
}

/**
 * Construye la cadena de middleware de una interacción: el global del bot
 * primero (el id repetido en el específico se ignora: global prevalece).
 */
export function cadenaDeEjecucion<C extends ContextoBase>(
  global: readonly MiddlewareDefinition[] | undefined,
  especifico: readonly MiddlewareDefinition[] | undefined,
): MiddlewareChain<C> {
  const cadena = createMiddlewareChain<C>();
  for (const definicion of global ?? []) {
    cadena.use(definicion);
  }
  for (const definicion of especifico ?? []) {
    if ((global ?? []).some((globalDef) => globalDef.id === definicion.id)) {
      continue;
    }
    cadena.use(definicion);
  }
  return cadena;
}
