import { Events, type BaseInteraction, type Client } from 'discord.js';
import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import { createCommandDispatcher, createCommandRegistry, type CommandDefinition, type CommandRegistry, type DispatchObservation } from '@framework/commands';
import { createEventManager, type EventDefinition, type EventManager, type EventObservation } from '@framework/events';
import { createInteractionRouter, type InteractionHandlerDefinition, type InteractionRouter, type InteractionObservation } from '@framework/interactions';
import { createPermissionManager, type Authorizer, type PermissionManager } from '@framework/permissions';
import type { MiddlewareDefinition } from '@framework/middleware';
import type { CooldownManager, RateLimiter } from '@framework/limits';
import { BotStartupError } from './errors';
import type { BotPermissionsConfig, CommandSyncOptions } from './definition';

/** Rasgos de Discord declarados por la definición del bot. */
export interface DiscordFeatures {
  readonly commands?: readonly CommandDefinition[];
  readonly events?: readonly EventDefinition[];
  readonly interactionHandlers?: readonly InteractionHandlerDefinition[];
  readonly commandSync?: CommandSyncOptions;
  /** Configuración de permisos (puede llegar como promesa por las siembras). */
  readonly permissions?: BotPermissionsConfig | Promise<BotPermissionsConfig>;
  readonly middleware?: readonly MiddlewareDefinition[];
}

/** Componentes de un bot construidos a partir de sus rasgos. */
export interface PreparedDiscordFeatures {
  readonly registry: CommandRegistry;
  readonly dispatcher: ReturnType<typeof createCommandDispatcher>;
  readonly router: InteractionRouter;
  readonly events: EventManager;
  readonly commandSync: CommandSyncOptions;
  readonly authorizer: Authorizer | undefined;
  /** Gestor de permisos cuando está configurado (para registro de roles por módulos). */
  readonly permissionManager: PermissionManager | undefined;
  /**
   * Middleware global del bot (referencia viva): los módulos pueden aportar
   * capas después de la preparación y el dispatcher/enrutador las verán en
   * las siguientes ejecuciones.
   */
  readonly middleware: MiddlewareDefinition[];
}

/** Base de construcción de componentes con los transversales del bot. */
export interface PreparacionBase {
  readonly logger: Logger;
  readonly botId: string;
  readonly cooldowns?: CooldownManager;
  readonly rateLimiter?: RateLimiter;
  readonly onCommandDispatch?: (observacion: DispatchObservation) => void;
  readonly onInteractionDispatch?: (observacion: InteractionObservation) => void;
  readonly onEvent?: (observacion: EventObservation) => void;
}

/**
 * Construye los componentes de Discord del bot (registro de comandos,
 * dispatcher, enrutador de interacciones, gestor de eventos y gestor de
 * permisos) con los límites y observadores transversales. Se ejecuta siempre,
 * también en modo local sin token, para validar las definiciones (duplicados,
 * nombres, customIds, roles) antes de arrancar.
 */
export async function prepareDiscordFeatures(
  features: DiscordFeatures,
  base: PreparacionBase,
): Promise<PreparedDiscordFeatures> {
  try {
    const registry = createCommandRegistry();
    registry.registerAll(features.commands ?? []);
    const permissionManager =
      features.permissions !== undefined ? await crearGestorPermisos(await features.permissions, base) : undefined;
    const authorizer: Authorizer | undefined = permissionManager;
    // Copia mutable compartida por dispatcher y enrutador: los módulos aportan
    // capas después de la preparación (misma referencia, lectura en cada despacho).
    const middleware = [...(features.middleware ?? [])];
    const limits =
      base.cooldowns !== undefined && base.rateLimiter !== undefined
        ? { cooldowns: base.cooldowns, rateLimiter: base.rateLimiter }
        : undefined;
    const router = createInteractionRouter({
      logger: base.logger,
      botId: base.botId,
      ...(authorizer !== undefined ? { authorizer } : {}),
      globalMiddleware: middleware,
      ...(limits !== undefined ? { limits } : {}),
      ...(base.onInteractionDispatch !== undefined ? { onDispatch: base.onInteractionDispatch } : {}),
    });
    router.registerAll(features.interactionHandlers ?? []);
    const events = createEventManager({
      logger: base.logger,
      botId: base.botId,
      ...(base.onEvent !== undefined ? { onResult: base.onEvent } : {}),
    });
    events.registerAll(features.events ?? []);
    const commandSync = normalizarSync(features.commandSync);
    base.logger.info(
      `Componentes de Discord: ${registry.size} comando(s), ${events.size} listener(s) de eventos, ${router.size} handler(s) de interacción${
        authorizer !== undefined ? ', autorizador de permisos activo' : ''
      }.`,
    );
    return {
      registry,
      dispatcher: createCommandDispatcher({
        registry,
        logger: base.logger,
        botId: base.botId,
        ...(authorizer !== undefined ? { authorizer } : {}),
        globalMiddleware: middleware,
        ...(limits !== undefined ? { limits } : {}),
        ...(base.onCommandDispatch !== undefined ? { onDispatch: base.onCommandDispatch } : {}),
      }),
      router,
      events,
      commandSync,
      authorizer,
      permissionManager,
      middleware,
    };
  } catch (error) {
    throw new BotStartupError(`Error al preparar los componentes de Discord: ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

async function crearGestorPermisos(
  config: BotPermissionsConfig,
  base: { readonly logger: Logger; readonly botId: string },
): Promise<PermissionManager> {
  const manager = createPermissionManager({
    provider: config.provider,
    logger: base.logger,
    botId: base.botId,
    ...(config.roleSource !== undefined ? { roleSource: config.roleSource } : {}),
  });
  manager.registerRoles(config.roles ?? []);
  await manager.initialize();
  return manager;
}

function normalizarSync(commandSync: CommandSyncOptions | undefined): CommandSyncOptions {
  const sync = commandSync ?? { scope: 'global' };
  if (sync.scope !== 'global' && sync.scope !== 'guild' && sync.scope !== 'off') {
    throw new BotStartupError("El ámbito de registro de comandos debe ser 'global', 'guild' u 'off'.");
  }
  if (sync.scope === 'guild' && (sync.guildId ?? '').trim() === '') {
    throw new BotStartupError(
      "El ámbito 'guild' exige indicar 'guildId' en commandSync (servidor de desarrollo).",
    );
  }
  return sync;
}

/** Manejador adjuntado al cliente; permite desadjuntarlo al detener el bot. */
export interface AttachedDiscordFeatures {
  dispose(client: Client): void;
}

/**
 * Adjunta los componentes al cliente conectado: listeners de eventos,
 * enrutado centralizado de interacciones y registro de los comandos ante la
 * API de Discord según el ámbito configurado.
 */
export async function attachDiscordFeatures(
  client: Client,
  prepared: PreparedDiscordFeatures,
  logger: Logger,
): Promise<AttachedDiscordFeatures> {
  prepared.events.attach(client);
  const listener = (interaction: BaseInteraction): void => {
    // Aislamiento total por subsistema: una interacción malformada que reviente
    // el despacho (p. ej. al construir el contexto) queda registrada y nunca
    // escala a una promesa rechazada no manejada que apague el proceso.
    void prepared.dispatcher.handle(interaction).catch((error: unknown) => {
      logger.error(`Error no controlado al despachar un comando: ${errorMessage(error)}`);
    });
    void prepared.router.handle(interaction).catch((error: unknown) => {
      logger.error(`Error no controlado al enrutar una interacción: ${errorMessage(error)}`);
    });
  };
  client.on(Events.InteractionCreate, listener);
  await sincronizarComandos(client, prepared, logger);
  return {
    dispose: (cliente: Client): void => {
      cliente.off(Events.InteractionCreate, listener);
      prepared.events.detach(cliente);
    },
  };
}

/**
 * Registra los comandos del bot ante Discord. Con registro vacío no se toca
 * la aplicación (evita borrar comandos existentes por accidente).
 */
async function sincronizarComandos(
  client: Client,
  prepared: PreparedDiscordFeatures,
  logger: Logger,
): Promise<void> {
  if (prepared.commandSync.scope === 'off') {
    logger.info('Sincronización de comandos ante Discord desactivada por configuración.');
    return;
  }
  const payloads = prepared.registry.toJSON();
  if (payloads.length === 0) {
    logger.info('El bot no declara comandos slash: no se registra nada ante Discord.');
    return;
  }
  try {
    if (prepared.commandSync.scope === 'guild') {
      const guildId = prepared.commandSync.guildId ?? '';
      const guild = await client.guilds.fetch(guildId);
      await guild.commands.set(payloads);
      logger.info(`Comandos registrados en el servidor '${guildId}' (${payloads.length}).`);
    } else {
      const application = client.application;
      if (application === null) {
        throw new Error('client.application no está disponible tras ready.');
      }
      await application.commands.set(payloads);
      logger.info(`Comandos globales registrados ante Discord (${payloads.length}).`);
    }
  } catch (error) {
    throw new BotStartupError(`No se pudieron registrar los comandos ante Discord: ${errorMessage(error)}`, {
      cause: error,
    });
  }
}
