import type { Client } from 'discord.js';
import type { Logger } from '@framework/logger';
import type { Validator } from '@framework/validation';
import type { CommandDefinition } from '@framework/commands';
import type { EventDefinition } from '@framework/events';
import type { InteractionHandlerDefinition, InteractionKind } from '@framework/interactions';

export type { InteractionKind };
import type { MiddlewareDefinition } from '@framework/middleware';
import type { RoleDefinition } from '@framework/permissions';
import type { CacheApi } from '@framework/cache';
import type { DatabaseClient, DatabaseService } from '@framework/database';
import type { Scheduler, TaskDefinition, TaskState } from '@framework/scheduler';
import type { Counter, DurationObserver, Gauge, MetricSnapshot, MetricsRegistry } from '@framework/metrics';
import type {
  ActionDescriptor,
  CooldownManager,
  CooldownPolicy,
  CooldownResult,
  RateLimitPolicy,
  RateLimitResult,
  RateLimiter,
} from '@framework/limits';

/** Modo de ejecución del bot anfitrión. */
export type ModuleRunMode = 'development' | 'production';

/** Estado del ciclo de vida de un módulo instalado. */
export type ModuleState = 'registered' | 'installed' | 'started' | 'stopped' | 'failed';

/** Dependencia declarada sobre otro módulo. */
export interface ModuleDependency {
  readonly id: string;
  /** Rango compatible (ver semver.ts); omitida = cualquier versión. */
  readonly version?: string;
  /** Opcional: si no está activa, el módulo sigue funcionando sin ella. */
  readonly optional?: boolean;
}

/** Registro de comandos accesible desde un módulo. */
export interface CommandRegistrationView {
  register(command: CommandDefinition): void;
  unregister(name: string): boolean;
}

/** Registro de eventos accesible desde un módulo. */
export interface EventRegistrationView {
  register(definition: EventDefinition): void;
  unregister(id: string): boolean;
}

/** Registro de interacciones accesible desde un módulo. */
export interface InteractionRegistrationView {
  register(handler: InteractionHandlerDefinition): void;
  unregister(kind: InteractionKind, customId: string): boolean;
}

/** Middleware global del bot, al que el módulo puede aportar capas. */
export interface MiddlewareRegistrationView {
  use(definition: MiddlewareDefinition): void;
}

/** Registro de funcionalidades del framework disponible para el módulo. */
export interface ModuleRegistrations {
  readonly commands: CommandRegistrationView;
  readonly events: EventRegistrationView;
  readonly interactions: InteractionRegistrationView;
  readonly middleware: MiddlewareRegistrationView;
}

/** Vista de permisos disponible para el módulo. */
export interface ModulePermissionsView {
  registerRole(role: RoleDefinition): void;
}

/** Registro de servicios del bot (ver services.ts). */
export interface ServiceRegistryView {
  /** Registra un servicio proporcionado por el módulo en ejecución. */
  provide<T>(serviceId: string, factory: (context: ModuleContext<unknown>) => T | Promise<T>): void;
  /** Resuelve un servicio; exige dependencia declarada sobre su proveedor. */
  resolve<T>(serviceId: string): Promise<T>;
}

/** Tareas del módulo: se registran con id propio y se cancelan al detenerlo. */
export interface ModuleTasksView {
  register(task: TaskDefinition): void;
  unregister(id: string): boolean;
  pause(id: string): boolean;
  resume(id: string): boolean;
  stateOf(id: string): TaskState | undefined;
}

/** Métricas del módulo, con nombres acotados a su propio espacio. */
export interface ModuleMetricsView {
  counter(name: string, labels?: Readonly<Record<string, string>>): Counter;
  gauge(name: string, labels?: Readonly<Record<string, string>>): Gauge;
  duration(name: string, labels?: Readonly<Record<string, string>>): DurationObserver;
  /** Snapshot de las series propias del módulo. */
  snapshot(): readonly MetricSnapshot[];
}

/** Límites (cooldowns y rate limiting) con claves propias del módulo. */
export interface ModuleLimitsView {
  cooldown(action: ActionDescriptor, policy: CooldownPolicy): Promise<CooldownResult>;
  cooldownRemaining(action: ActionDescriptor, policy: CooldownPolicy): Promise<number>;
  cooldownReset(action: ActionDescriptor, policy: CooldownPolicy): Promise<boolean>;
  rateLimit(action: ActionDescriptor, policy: RateLimitPolicy): Promise<RateLimitResult>;
  rateLimitReset(action: ActionDescriptor, policy: RateLimitPolicy): Promise<boolean>;
}

/** Reporte de errores del módulo hacia la gestión centralizada del bot. */
export interface ModuleErrorsView {
  report(error: unknown, detail?: { readonly moduleId?: string; readonly commandName?: string; readonly taskId?: string }): void;
}

/** Cliente Discord del bot, disponible cuando esté conectado. */
export interface ModuleDiscordAccess {
  readonly client: Client | null;
}

/** Capacidades del framework que el anfitrión entrega al sistema de módulos. */
export interface ModuleCapabilities {
  readonly registrations: ModuleRegistrations;
  readonly permissions: ModulePermissionsView;
  readonly database: DatabaseService<DatabaseClient> | undefined;
  readonly cache: CacheApi | undefined;
  readonly discord: ModuleDiscordAccess;
  readonly env: Readonly<Record<string, unknown>>;
  /** Planificador de tareas del bot (con limpieza por propietario). */
  readonly scheduler: Scheduler | undefined;
  /** Registro de métricas del bot. */
  readonly metrics: MetricsRegistry | undefined;
  /** Compuerta de límites del bot (cooldowns y rate limiting). */
  readonly cooldowns: CooldownManager | undefined;
  readonly rateLimiter: RateLimiter | undefined;
  /** Gestor central de errores del bot. */
  readonly errors: ModuleErrorsView | undefined;
}

/** Contexto controlado entregado a cada fase del módulo. */
export interface ModuleContext<C = unknown> {
  readonly moduleId: string;
  readonly botId: string;
  readonly mode: ModuleRunMode;
  readonly logger: Logger;
  /** Configuración validada del módulo para esta instancia de bot. */
  readonly config: C;
  readonly registrations: ModuleRegistrations;
  readonly permissions: ModulePermissionsView;
  readonly services: ServiceRegistryView;
  readonly database: DatabaseService<DatabaseClient> | undefined;
  readonly cache: CacheApi | undefined;
  readonly discord: ModuleDiscordAccess;
  readonly env: Readonly<Record<string, unknown>>;
  /** Tareas programadas propias del módulo (se cancelan al detenerlo). */
  readonly tasks: ModuleTasksView;
  /** Métricas propias del módulo (nombres acotados a su espacio). */
  readonly metrics: ModuleMetricsView;
  /** Límites con claves acotadas al módulo. */
  readonly limits: ModuleLimitsView;
  /** Reporte de errores hacia la gestión centralizada del bot. */
  readonly errors: ModuleErrorsView;
}

/** Definición de un módulo del framework. */
export interface ModuleDefinition<C = unknown> {
  readonly id: string;
  readonly name?: string;
  /** Versión del módulo (x.y.z). */
  readonly version: string;
  readonly description?: string;
  readonly dependencies?: readonly ModuleDependency[];
  /** Esquema de validación de la configuración por bot (superficie `s`). */
  readonly configSchema?: Validator<C>;
  readonly defaultConfig?: C;
  /** Registro de funcionalidades y servicios. */
  setup?(context: ModuleContext<C>): void | Promise<void>;
  /** Inicialización en caliente (recursos, arranque de tareas). */
  start?(context: ModuleContext<C>): void | Promise<void>;
  /** Liberación de recursos propios del módulo. */
  stop?(context: ModuleContext<C>): void | Promise<void>;
}

/** Instancia de módulo activada en un bot con su configuración. */
export interface ModuleEntry {
  readonly module: ModuleDefinition<never> | ModuleDefinition<unknown>;
  /** Desactivado: no registra comandos, eventos, handlers ni servicios. */
  readonly enabled?: boolean;
  /** Configuración específica del bot para el módulo (se valida con el esquema). */
  readonly config?: unknown;
}
