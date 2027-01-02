import type { BaseInteraction, ChatInputCommandInteraction } from 'discord.js';
import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import type { Authorizer } from '@framework/permissions';
import type { MiddlewareDefinition } from '@framework/middleware';
import { createMiddlewareChain } from '@framework/middleware';
import type { ActionDescriptor } from '@framework/limits';
import {
  autorizarAccion,
  createResponder,
  fuenteDeAutorizacion,
  requisitos,
  type InteractionAuthSource,
  type Responder,
} from '@framework/interactions';
import { UnknownSubcommandError } from './errors';
import { comprobarCooldown, comprobarRateLimit, responderLimitacion, type LimitsGate } from '@framework/limits';
import type { CommandRegistry } from './registry';
import type { CommandContext, CommandDefinition, CommandExecutor } from './types';

/** Resultado del despacho de una interacción de comando. */
export type CommandResult =
  | 'ignored'
  | 'executed'
  | 'unknown'
  | 'skipped'
  | 'denied'
  | 'blocked'
  | 'error'
  | 'limited';

/** Observación de un despacho, para métricas y gestión de errores. */
export interface DispatchObservation {
  readonly commandName: string;
  readonly result: CommandResult;
  readonly durationMs: number;
  /** Qué sistema limitó la ejecución (solo con result 'limited'). */
  readonly limitedBy?: 'cooldown' | 'rate-limit';
  /** Error original cuando result es 'error'. */
  readonly error?: unknown;
}

export interface CommandDispatcherOptions {
  readonly registry: CommandRegistry;
  readonly logger: Logger;
  readonly botId?: string;
  /** Autorizador de permisos del bot; requerido para comandos protegidos. */
  readonly authorizer?: Authorizer;
  /** Middleware global del bot; se ejecuta antes del específico del comando. */
  readonly globalMiddleware?: readonly MiddlewareDefinition[];
  /** Compuerta de límites (cooldowns y rate limiting) del bot. */
  readonly limits?: LimitsGate;
  /** Observador de despachos (métricas, errores centralizados). */
  readonly onDispatch?: (observacion: DispatchObservation) => void;
  /** Sustituye el comportamiento por defecto ante comandos desconocidos. */
  readonly onUnknown?: (info: {
    readonly commandName: string;
    readonly respond: Responder;
    readonly logger: Logger;
  }) => void | Promise<void>;
}

/**
 * Despacha interacciones de comandos de barra contra el registro del bot:
 * aplica rate limiting (protege la infraestructura), autoriza, aplica el
 * cooldown (espera entre usos legítimos), ejecuta la cadena de middleware,
 * enruta subcomandos/grupos y controla errores. Instancia por bot.
 */
export class CommandDispatcher {
  constructor(private readonly options: CommandDispatcherOptions) {}

  async handle(interaction: BaseInteraction): Promise<CommandResult> {
    if (!interaction.isChatInputCommand()) {
      return 'ignored';
    }
    const inicio = Date.now();
    if (interaction.replied || interaction.deferred) {
      this.options.logger.warn(
        `Se ignoró una ejecución duplicada del comando '${interaction.commandName}' (interacción ya respondida).`,
      );
      this.notificar(interaction.commandName, 'skipped', inicio);
      return 'skipped';
    }
    const command = this.options.registry.get(interaction.commandName);
    if (command === undefined) {
      return this.desconocido(interaction);
    }
    const context = this.crearContexto(interaction);
    const accion = this.accionDe(interaction);
    try {
      const limitado = await this.aplicarRateLimit(command, accion, context);
      if (limitado !== null) {
        this.notificar(command.name, 'limited', inicio, limitado);
        return 'limited';
      }
      const decision = await this.autorizar(command, context, interaction);
      if (!decision.allowed) {
        this.registrarDenegacion(command.name, interaction.user.id, decision.outcome, decision.trace);
        await this.responderDenegacion(command, context);
        this.notificar(command.name, 'denied', inicio);
        return 'denied';
      }
      const enfriado = await this.aplicarCooldown(command, accion, context);
      if (enfriado !== null) {
        this.notificar(command.name, 'limited', inicio, enfriado);
        return 'limited';
      }
      const cadena = this.cadena(command.middleware);
      const ejecutado = await cadena.run(context, async () => {
        await this.ejecutar(command, context);
      });
      const resultado: CommandResult = ejecutado ? 'executed' : 'blocked';
      this.notificar(command.name, resultado, inicio);
      return resultado;
    } catch (error) {
      this.options.logger.error(`El comando '${command.name}' falló: ${errorMessage(error)}`);
      await this.disculparse(context);
      this.notificar(command.name, 'error', inicio, undefined, error);
      return 'error';
    }
  }

  private notificar(commandName: string, result: CommandResult, inicio: number, limitedBy?: 'cooldown' | 'rate-limit', error?: unknown): void {
    this.options.onDispatch?.({
      commandName,
      result,
      durationMs: Date.now() - inicio,
      ...(limitedBy !== undefined ? { limitedBy } : {}),
      ...(error !== undefined ? { error } : {}),
    });
  }

  private accionDe(interaction: ChatInputCommandInteraction): ActionDescriptor {
    return {
      commandName: interaction.commandName,
      userId: interaction.user.id,
      guildId: interaction.guildId ?? null,
    };
  }

  private async aplicarRateLimit(command: CommandDefinition, accion: ActionDescriptor, context: CommandContext): Promise<'rate-limit' | null> {
    if (this.options.limits === undefined || command.rateLimit === undefined) {
      return null;
    }
    const rechazo = await comprobarRateLimit(this.options.limits, accion, command.rateLimit, this.options.logger);
    if (rechazo !== null) {
      await responderLimitacion(context.respond, rechazo, this.options.logger);
      return 'rate-limit';
    }
    return null;
  }

  private async aplicarCooldown(command: CommandDefinition, accion: ActionDescriptor, context: CommandContext): Promise<'cooldown' | null> {
    if (this.options.limits === undefined || command.cooldown === undefined) {
      return null;
    }
    const rechazo = await comprobarCooldown(this.options.limits, accion, command.cooldown, this.options.logger);
    if (rechazo !== null) {
      await responderLimitacion(context.respond, rechazo, this.options.logger);
      return 'cooldown';
    }
    return null;
  }

  private crearContexto(interaction: ChatInputCommandInteraction): CommandContext {
    return {
      interaction,
      client: interaction.client,
      logger: this.options.logger,
      botId: this.options.botId ?? '',
      respond: createResponder(interaction),
      action: {
        source: 'command',
        id: interaction.commandName,
        userId: interaction.user.id,
        guildId: interaction.guildId ?? null,
      },
    };
  }

  private async autorizar(
    command: CommandDefinition,
    context: CommandContext,
    interaction: ChatInputCommandInteraction,
  ): Promise<{ allowed: boolean; outcome: string; trace: readonly string[] }> {
    const fuente: InteractionAuthSource = fuenteDeAutorizacion(interaction);
    return autorizarAccion(
      this.options.authorizer,
      fuente,
      command.permissions !== undefined ? requisitos(command.permissions) : undefined,
      command.policy,
      context,
      this.options.logger,
      `comando '${command.name}'`,
    );
  }

  private registrarDenegacion(commandName: string, userId: string, outcome: string, trace: readonly string[]): void {
    this.options.logger.warn(
      `Acceso denegado al comando '${commandName}' para el usuario '${userId}' (motivo: ${outcome}).`,
    );
    if (trace.length > 0) {
      this.options.logger.debug(`Traza de autorización: ${trace.join(' | ')}`);
    }
  }

  private async responderDenegacion(command: CommandDefinition, context: CommandContext): Promise<void> {
    try {
      await context.respond.ephemeralReply(command.denialMessage ?? 'No tienes permiso para usar este comando.');
    } catch (error) {
      this.options.logger.warn(`No se pudo notificar la denegación: ${errorMessage(error)}`);
    }
  }

  private cadena(especifico: readonly MiddlewareDefinition[] | undefined) {
    const cadena = createMiddlewareChain<CommandContext>();
    for (const global of this.options.globalMiddleware ?? []) {
      cadena.use(global);
    }
    for (const definicion of especifico ?? []) {
      if ((this.options.globalMiddleware ?? []).some((global) => global.id === definicion.id)) {
        continue; // El middleware global prevalece sobre el específico con el mismo id.
      }
      cadena.use(definicion);
    }
    return cadena;
  }

  private async ejecutar(command: CommandDefinition, context: CommandContext): Promise<void> {
    if (command.execute !== undefined) {
      await command.execute(context);
      return;
    }
    const group = context.interaction.options.getSubcommandGroup(false);
    const sub = context.interaction.options.getSubcommand(false);
    const executor: CommandExecutor | undefined =
      group !== null
        ? command.subcommandGroups?.[group]?.[sub ?? '']
        : command.subcommands?.[sub ?? ''];
    if (executor === undefined) {
      throw new UnknownSubcommandError(
        `La rama '${group !== null ? `${group} ` : ''}${sub ?? ''}' no tiene ejecutor en el comando '${command.name}'.`,
      );
    }
    await executor(context);
  }

  private async desconocido(interaction: ChatInputCommandInteraction): Promise<'unknown'> {
    this.options.logger.warn(`Comando desconocido: '${interaction.commandName}'.`);
    const respond = createResponder(interaction);
    const handler =
      this.options.onUnknown ??
      (async ({ respond: responder }): Promise<void> => {
        await responder.ephemeralReply('Este comando no está disponible.');
      });
    try {
      await handler({ commandName: interaction.commandName, respond, logger: this.options.logger });
    } catch (error) {
      this.options.logger.warn(
        `No se pudo notificar el comando desconocido '${interaction.commandName}': ${errorMessage(error)}`,
      );
    }
    return 'unknown';
  }

  /** Intenta una disculpa efímera tras un error, sin fallar si la interacción ya expiró. */
  private async disculparse(context: CommandContext): Promise<void> {
    if (context.interaction.replied || context.interaction.deferred) {
      return;
    }
    try {
      await context.respond.ephemeralReply('El comando falló inesperadamente. Vuelve a intentarlo.');
    } catch (error) {
      this.options.logger.warn(`No se pudo notificar el fallo del comando: ${errorMessage(error)}`);
    }
  }
}

/** Crea un dispatcher de comandos gestionado por el framework. */
export function createCommandDispatcher(options: CommandDispatcherOptions): CommandDispatcher {
  return new CommandDispatcher(options);
}
