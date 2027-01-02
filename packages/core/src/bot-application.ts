import { errorMessage, type HealthReport, type ServiceLifecycle } from '@framework/shared';
import type { Logger } from '@framework/logger';
import { createMetricsRegistry, type MetricsRegistry } from '@framework/metrics';
import { BotStartupError } from './errors';
import { DiscordService, type IntentName } from './discord/discord-service';
import { aggregateHealth } from './health-report';
import { createErrorManager, type BotErrorHandler, type ErrorManager } from './error-manager';
import { crearTransversales, type Transversales } from './transversal';
import {
  attachDiscordFeatures,
  prepareDiscordFeatures,
  type AttachedDiscordFeatures,
  type DiscordFeatures,
  type PreparedDiscordFeatures,
} from './wiring';
import type {
  BotContext,
  BotHealth,
  BotInstance,
  BotLimitsConfig,
  BotMode,
  BotSchedulerConfig,
  BotServices,
  BotState,
} from './definition';
import type { CommonBotEnv } from './env/common-bot-env';
import { createModuleHost, type ModuleHost } from './module-host';
import type { ModuleEntry } from '@framework/modules';
import type { TaskDefinition } from '@framework/scheduler';

interface BotApplicationOptions<Env extends CommonBotEnv> {
  readonly id: string;
  readonly name: string;
  readonly intents: readonly IntentName[];
  readonly requiresTokenAlways: boolean;
  readonly services?: (context: BotContext<Env>) => BotServices;
  /** Fábrica de rasgos de Discord: recibe el contexto ya validado. */
  readonly features: (context: BotContext<Env>) => DiscordFeatures;
  readonly modules?: readonly ModuleEntry[];
  readonly tasks?: readonly TaskDefinition[];
  readonly schedulerConfig?: BotSchedulerConfig;
  readonly limitsConfig?: BotLimitsConfig;
  readonly errorHandlers?: readonly BotErrorHandler[];
  readonly env: Env;
  readonly logger: Logger;
}

interface ServicioRegistrado {
  readonly name: string;
  readonly service: ServiceLifecycle;
}

/**
 * Orquestación del ciclo de vida de un bot: servicios, sistemas transversales
 * (métricas, errores, límites y planificador), componentes de Discord,
 * módulos y Discord al final; apagado en orden inverso y healthcheck agregado.
 */
export class BotApplication<Env extends CommonBotEnv> implements BotInstance<Env> {
  private readonly serviciosIniciados: ServicioRegistrado[] = [];
  private discord: DiscordService | undefined;
  private preparados: PreparedDiscordFeatures | undefined;
  private adjuntados: AttachedDiscordFeatures | undefined;
  private hostModulos: ModuleHost | undefined;
  private transversales: Transversales | undefined;
  private readonly metricas: MetricsRegistry;
  private readonly gestorErrores: ErrorManager;
  private estado: BotState = 'created';

  constructor(private readonly options: BotApplicationOptions<Env>) {
    this.metricas = createMetricsRegistry();
    this.gestorErrores = createErrorManager({
      logger: this.logger,
      ...(options.errorHandlers !== undefined && options.errorHandlers.length > 0
        ? { handlers: options.errorHandlers }
        : {}),
    });
  }

  get id(): string {
    return this.options.id;
  }

  get name(): string {
    return this.options.name;
  }

  get env(): Env {
    return this.options.env;
  }

  get logger(): Logger {
    return this.options.logger;
  }

  get metrics(): MetricsRegistry {
    return this.metricas;
  }

  get state(): BotState {
    return this.estado;
  }

  get mode(): BotMode {
    return this.options.env.NODE_ENV === 'production' ? 'production' : 'development';
  }

  async start(): Promise<void> {
    if (this.estado !== 'created') {
      throw new Error(`No se puede iniciar el bot en estado '${this.estado}'.`);
    }
    const token = this.options.env.DISCORD_TOKEN;
    if (token === undefined) {
      if (this.mode === 'production' || this.options.requiresTokenAlways) {
        throw new BotStartupError('DISCORD_TOKEN es obligatorio para este bot y no está definido.');
      }
      this.logger.warn(
        'DISCORD_TOKEN no está definido: se ejecutará en modo local de desarrollo, sin conexión a Discord.',
      );
    }

    this.estado = 'starting';
    const context: BotContext<Env> = { env: this.options.env, logger: this.logger, mode: this.mode };
    const declarados = this.options.services?.(context) ?? {};

    try {
      for (const [name, service] of Object.entries(declarados)) {
        this.logger.info(`Iniciando servicio '${name}'...`);
        try {
          await service.start();
        } catch (error) {
          throw new BotStartupError(`El servicio '${name}' no pudo iniciarse: ${errorMessage(error)}`, {
            cause: error,
          });
        }
        this.serviciosIniciados.push({ name, service });
      }
      this.transversales = crearTransversales({
        logger: this.logger,
        botId: this.options.id,
        services: declarados,
        schedulerConfig: this.options.schedulerConfig,
        limitsConfig: this.options.limitsConfig,
        tasks: this.options.tasks,
        metrics: this.metricas,
        errorManager: this.gestorErrores,
      });
      await this.transversales.scheduler.start();
      this.preparados = await prepareDiscordFeatures(this.options.features(context), {
        logger: this.logger,
        botId: this.options.id,
        cooldowns: this.transversales.cooldowns,
        rateLimiter: this.transversales.rateLimiter,
        onCommandDispatch: this.transversales.observadores.onCommandDispatch,
        onInteractionDispatch: this.transversales.observadores.onInteractionDispatch,
        onEvent: this.transversales.observadores.onEvent,
      });
      if ((this.options.modules ?? []).length > 0) {
        this.hostModulos = createModuleHost({
          logger: this.logger,
          botId: this.options.id,
          mode: this.mode,
          env: this.options.env as unknown as Readonly<Record<string, unknown>>,
          transversales: this.transversales,
        });
        await this.hostModulos.install(this.options.modules ?? [], this.preparados, declarados);
      }
      if (token !== undefined) {
        this.discord = new DiscordService(this.logger.child('discord'), this.options.intents);
        await this.discord.start(token);
        this.hostModulos?.discord.conectar(this.discord.getClient());
        this.adjuntados = await attachDiscordFeatures(this.discord.getClient(), this.preparados, this.logger);
      }
    } catch (error) {
      this.estado = 'stopped';
      await this.revertir();
      throw error;
    }

    this.estado = 'started';
    this.anunciar(token !== undefined);
  }

  async stop(): Promise<void> {
    if (this.estado !== 'started') {
      throw new Error(`No se puede detener el bot en estado '${this.estado}'.`);
    }
    this.estado = 'stopping';
    const fallos: unknown[] = [];

    if (this.discord !== undefined) {
      try {
        this.adjuntados?.dispose(this.discord.getClient());
        await this.discord.stop();
      } catch (error) {
        fallos.push(error);
      }
      this.adjuntados = undefined;
      this.discord = undefined;
    }

    if (this.hostModulos !== undefined) {
      this.logger.info('Deteniendo módulos en orden inverso...');
      try {
        await this.hostModulos.stop();
      } catch (error) {
        fallos.push(error);
      }
      this.hostModulos = undefined;
    }

    fallos.push(...(await this.detenerTransversales()));

    for (const { name, service } of [...this.serviciosIniciados].reverse()) {
      this.logger.info(`Deteniendo servicio '${name}'...`);
      try {
        await service.stop();
      } catch (error) {
        fallos.push(error);
        this.logger.error(`Error al detener el servicio '${name}': ${errorMessage(error)}`);
      }
    }
    this.serviciosIniciados.length = 0;
    this.preparados = undefined;

    this.estado = 'stopped';
    this.logger.info(`Bot '${this.options.name}' detenido por completo.`);
    if (fallos.length > 0) {
      throw new BotStartupError(`La detención del bot encontró ${fallos.length} error(es).`);
    }
  }

  async health(): Promise<BotHealth> {
    if (this.estado !== 'started') {
      throw new Error('La salud solo se comprueba con el bot iniciado.');
    }
    const discord: HealthReport = this.discord
      ? this.discord.health()
      : { healthy: true, detail: 'conexión omitida (sin token / modo local)' };
    const aggregate = await aggregateHealth(this.serviciosIniciados, discord);
    this.actualizarGauges(aggregate.services);
    return {
      botId: this.options.id,
      mode: this.mode,
      ...aggregate,
      ...(this.transversales !== undefined
        ? { scheduler: await this.transversales.scheduler.health() }
        : {}),
    };
  }

  /** Gauges de estado de servicios, planificador y módulos en las métricas. */
  private actualizarGauges(saludServicios: Readonly<Record<string, HealthReport>>): void {
    for (const [name, report] of Object.entries(saludServicios)) {
      // El gauge refleja la salud real comprobada, no la supuesta.
      this.metricas.gauge('services.healthy', { service: name }).set(report.healthy ? 1 : 0);
    }
    if (this.transversales !== undefined) {
      this.metricas.gauge('scheduler.tasks').set(this.transversales.scheduler.size);
    }
    if (this.hostModulos !== undefined) {
      this.metricas.gauge('modules.active').set(this.hostModulos.moduleCount);
    }
  }

  private async detenerTransversales(): Promise<unknown[]> {
    if (this.transversales === undefined) {
      return [];
    }
    const fallos: unknown[] = [];
    try {
      await this.transversales.scheduler.stop();
    } catch (error) {
      fallos.push(error);
      this.logger.error(`Error al detener el planificador: ${errorMessage(error)}`);
    }
    try {
      await this.transversales.storage.stop();
    } catch (error) {
      fallos.push(error);
      this.logger.error(`Error al liberar el almacenamiento de límites: ${errorMessage(error)}`);
    }
    this.transversales = undefined;
    return fallos;
  }

  private async revertir(): Promise<void> {
    if (this.hostModulos !== undefined) {
      try {
        await this.hostModulos.stop();
      } catch (error) {
        this.logger.error(`Error al revertir los módulos: ${errorMessage(error)}`);
      }
      this.hostModulos = undefined;
    }
    fallosTransversales(await this.detenerTransversales(), this.logger);
    if (this.discord !== undefined) {
      try {
        await this.discord.stop();
      } catch (error) {
        this.logger.error(`Error al revertir Discord: ${errorMessage(error)}`);
      }
      this.discord = undefined;
    }
    for (const { name, service } of [...this.serviciosIniciados].reverse()) {
      try {
        await service.stop();
      } catch (error) {
        this.logger.error(`Error al revertir el servicio '${name}': ${errorMessage(error)}`);
      }
    }
    this.serviciosIniciados.length = 0;
  }

  private anunciar(discordConectado: boolean): void {
    const nombres = this.serviciosIniciados.map((servicio) => servicio.name);
    const tareas = this.transversales?.scheduler.size ?? 0;
    this.logger.info(`Bot '${this.options.name}' (${this.options.id}) iniciado.`);
    this.logger.info(
      `Modo: ${this.mode}. Discord: ${discordConectado ? 'conectado' : 'omitido (sin token)'}. Servicios: ${
        nombres.length > 0 ? nombres.join(', ') : 'ninguno'
      }. Tareas programadas: ${tareas}.`,
    );
  }
}

function fallosTransversales(fallos: readonly unknown[], logger: Logger): void {
  if (fallos.length > 0) {
    logger.error(`La reversión de los sistemas transversales registró ${fallos.length} error(es).`);
  }
}
