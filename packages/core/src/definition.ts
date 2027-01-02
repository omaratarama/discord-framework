import type { HealthReport, ServiceLifecycle } from '@framework/shared';
import type { Logger, LogLevel } from '@framework/logger';
import type { InferOutput, ObjectSchema } from '@framework/validation';
import type { CommandDefinition } from '@framework/commands';
import type { EventDefinition } from '@framework/events';
import type { InteractionHandlerDefinition } from '@framework/interactions';
import type { MiddlewareDefinition } from '@framework/middleware';
import type { PermissionProvider, RoleDefinition, RoleSource } from '@framework/permissions';
import type { ModuleEntry } from '@framework/modules';
import type { StorageFailureAction } from '@framework/limits';
import type { TaskDefinition } from '@framework/scheduler';
import type { MetricsRegistry } from '@framework/metrics';
import type { BotErrorHandler } from './error-manager';
import type { BotEnvFields, CommonBotEnv } from './env/common-bot-env';
import type { IntentName } from './discord/discord-service';

/** Modo de ejecución del bot, derivado de NODE_ENV. */
export type BotMode = 'development' | 'production';

/** Estados del ciclo de vida de la instancia. */
export type BotState = 'created' | 'starting' | 'started' | 'stopping' | 'stopped';

export type LogFormatOption = 'pretty' | 'json';

/** Opciones de registro de la instancia. */
export interface LoggingOptions {
  readonly level?: LogLevel;
  readonly format?: LogFormatOption;
}

/** Parámetros de comportamiento generales del bot. */
export interface BotBehavior {
  /** Prefijo para comandos con prefijo; se usará en próximas entregas. */
  readonly prefix?: string;
}

/** Contexto entregado a la fábrica de servicios del bot. */
export interface BotContext<Env> {
  readonly env: Env;
  readonly logger: Logger;
  readonly mode: BotMode;
}

/** Servicios gestionados por el núcleo, identificados por nombre. */
export interface BotServices {
  [serviceName: string]: ServiceLifecycle;
}

export interface DiscordOptions {
  /** Exige token también en desarrollo (por defecto solo se exige en producción). */
  readonly required?: boolean;
}

/** Ámbito de registro de los comandos slash del bot ante la API de Discord. */
export interface CommandSyncOptions {
  /**
   * 'global' los registra para todos los servidores; 'guild' solo en el
   * indicado; 'off' desactiva la sincronización automática al arrancar
   * (los comandos declarados se validan igualmente en local).
   */
  readonly scope: 'global' | 'guild' | 'off';
  /** Servidor de desarrollo; obligatorio cuando el ámbito es 'guild'. */
  readonly guildId?: string;
}

/** Configuración del planificador de tareas del bot. */
export interface BotSchedulerConfig {
  /**
   * Zona horaria IANA por defecto para las tareas que no la declaren
   * (p. ej. 'Europe/Madrid'). Siempre explícita: por defecto 'UTC'.
   */
  readonly timezone?: string;
  /**
   * Coordinación entre instancias: 'auto' (Redis si hay servicio de caché;
   * por defecto), 'redis' (exige caché) o 'none' (instancia única).
   */
  readonly coordination?: 'auto' | 'redis' | 'none';
  /** TTL del cerrojo de ejecución en ms; por defecto 60 000. */
  readonly lockTtlMs?: number;
}

/** Configuración de límites (cooldowns y rate limiting) del bot. */
export interface BotLimitsConfig {
  /** 'auto' (Redis si hay caché; por defecto), 'redis' o 'memory'. */
  readonly storage?: 'auto' | 'redis' | 'memory';
  /** Ante fallos del almacenamiento: 'deny' (defecto, fail-closed) o 'allow'. */
  readonly cooldownFailure?: StorageFailureAction;
  readonly rateLimitFailure?: StorageFailureAction;
}

/** Configuración de permisos del bot: roles propios y proveedor de asignaciones. */
export interface BotPermissionsConfig {
  /** Roles semilla del bot: se registran y el proveedor persistente los siembra. */
  readonly roles?: readonly RoleDefinition[];
  /** Fuente de permisos (memoria o PostgreSQL vía createPersistentPermissionProvider). */
  readonly provider: PermissionProvider;
  /** Fuente de roles persistente: al arrancar sustituye a los semilla. */
  readonly roleSource?: RoleSource;
}

/**
 * Definición estructural de un bot. La configuración sensible llega por
 * variables de entorno validadas con `envSchema`.
 */
export interface BotDefinition<S extends BotEnvFields = BotEnvFields> {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly envSchema: ObjectSchema<S>;
  readonly intents: readonly IntentName[];
  readonly services?: (context: BotContext<InferOutput<S>>) => BotServices;
  /** Comandos slash del bot (registrados y despachados por el framework). */
  readonly commands?: readonly CommandDefinition[];
  /** Listeners de eventos de Discord del bot. */
  readonly events?: readonly EventDefinition[];
  /** Handlers de interacciones de componentes (botones, menús, modales). */
  readonly interactionHandlers?: readonly InteractionHandlerDefinition[];
  /** Ámbito de registro de los comandos ante Discord; por defecto 'global'. */
  readonly commandSync?: CommandSyncOptions;
  /**
   * Permisos del bot (roles y proveedor). La fábrica recibe el contexto ya
   * validado —con los servicios ya iniciados— para poder construir proveedores
   * persistentes sobre el servicio de base de datos; puede devolver una
   * promesa (p. ej. para sembrar roles en el almacén al arrancar).
   */
  readonly permissions?: (context: BotContext<InferOutput<S>>) => BotPermissionsConfig | Promise<BotPermissionsConfig>;
  /** Middleware global: envuelve comandos e interacciones del bot. */
  readonly middleware?: readonly MiddlewareDefinition[];
  /** Módulos activados por este bot con su configuración independiente. */
  readonly modules?: readonly ModuleEntry[];
  /** Tareas programadas del bot (además de las que registren sus módulos). */
  readonly tasks?: readonly TaskDefinition[];
  /** Configuración del planificador (zona horaria, coordinación distribuida). */
  readonly scheduler?: BotSchedulerConfig;
  /** Configuración de límites (almacenamiento, política ante fallos). */
  readonly limits?: BotLimitsConfig;
  /** Manejadores de errores del bot: reciben el informe clasificado completo. */
  readonly errorHandlers?: readonly BotErrorHandler[];
  readonly logging?: LoggingOptions;
  readonly behavior?: BotBehavior;
  readonly discord?: DiscordOptions;
}

/** Informe de salud global del bot. */
export interface BotHealth {
  readonly botId: string;
  readonly mode: BotMode;
  readonly healthy: boolean;
  readonly discord: HealthReport;
  readonly services: Readonly<Record<string, HealthReport>>;
  /** Salud del planificador cuando el bot gestiona tareas. */
  readonly scheduler?: HealthReport;
}

/** Instancia de bot gestionada por el framework. */
export interface BotInstance<Env> {
  readonly id: string;
  readonly name: string;
  readonly mode: BotMode;
  readonly state: BotState;
  readonly env: Env;
  readonly logger: Logger;
  /** Registro de métricas del bot (contadores, gauges, duraciones). */
  readonly metrics: MetricsRegistry;
  start(): Promise<void>;
  stop(): Promise<void>;
  health(): Promise<BotHealth>;
}

export type { BotErrorHandler } from './error-manager';

export type { CommonBotEnv };
