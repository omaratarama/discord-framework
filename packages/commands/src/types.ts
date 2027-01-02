import type {
  ChatInputCommandInteraction,
  Client,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js';
import type { Logger } from '@framework/logger';
import type { ActionInfo, MiddlewareDefinition } from '@framework/middleware';
import type { PermissionsInput } from '@framework/permissions';
import type { CooldownPolicy, RateLimitPolicy } from '@framework/limits';
import type { Responder } from '@framework/interactions';

/** Contexto de ejecución de un comando. */
export interface CommandContext {
  readonly interaction: ChatInputCommandInteraction;
  readonly client: Client;
  readonly logger: Logger;
  readonly botId: string;
  /** Respuestas seguras con control de estado de la interacción. */
  readonly respond: Responder;
  /** Información de la acción, disponible para middleware transversal. */
  readonly action: ActionInfo;
}

/** Ejecutor de un comando o de una rama de subcomando. */
export type CommandExecutor = (context: CommandContext) => void | Promise<void>;

/** Ejecutores de subcomandos directos (`/comando sub`). */
export type SubcommandMap = Readonly<Record<string, CommandExecutor>>;

/** Ejecutores de subcomandos agrupados (`/comando grupo sub`). */
export type SubcommandGroupMap = Readonly<Record<string, Readonly<Record<string, CommandExecutor>>>>;

/** Política de acceso personalizada del comando. */
export type CommandPolicy = (context: CommandContext) => Promise<{ allowed: boolean; reason?: string }>;

/** Constructor de comando de barra: base, con opciones o con subcomandos. */
export type CommandData =
  | SlashCommandBuilder
  | SlashCommandOptionsOnlyBuilder
  | SlashCommandSubcommandsOnlyBuilder;

/**
 * Definición de un comando slash. Requiere `execute`, o bien `subcommands` /
 * `subcommandGroups`, nunca ambos modos a la vez. `data` admite el builder
 * encadenado con opciones (devuelve `SlashCommandOptionsOnlyBuilder`) y el de
 * subcomandos (`SlashCommandSubcommandsOnlyBuilder`).
 */
export interface CommandDefinition {
  readonly name: string;
  readonly data: CommandData;
  readonly execute?: CommandExecutor;
  readonly subcommands?: SubcommandMap;
  readonly subcommandGroups?: SubcommandGroupMap;
  /** Requisitos de permisos: lista (AND de todos) o { all, any }. */
  readonly permissions?: PermissionsInput;
  /** Política personalizada; se evalúa además de los permisos si ambos existen. */
  readonly policy?: CommandPolicy;
  /** Middleware específico del comando; se añade tras el global. */
  readonly middleware?: readonly MiddlewareDefinition[];
  /** Mensaje de denegación configurable; nunca revela los permisos exigidos. */
  readonly denialMessage?: string;
  /** Cooldown del comando: intervalo de espera por uso (alcance configurable). */
  readonly cooldown?: CooldownPolicy;
  /** Rate limiting del comando: frecuencia máxima en ventana (alcance configurable). */
  readonly rateLimit?: RateLimitPolicy;
}
