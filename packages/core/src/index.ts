export { createBot, defineBot } from './create-bot';
export type { CreateBotOptions } from './create-bot';
export { runBot } from './run';
export type { BotRunMode, RunBotOptions } from './run';
export type {
  BotBehavior,
  BotContext,
  BotDefinition,
  BotHealth,
  BotInstance,
  BotLimitsConfig,
  BotMode,
  BotPermissionsConfig,
  BotSchedulerConfig,
  BotServices,
  BotState,
  BotErrorHandler,
  CommandSyncOptions,
  DiscordOptions,
  LoggingOptions,
} from './definition';
export { commonBotEnvFields } from './env/common-bot-env';
export type { BotEnvFields, CommonBotEnv, CommonBotEnvFields, NodeEnv } from './env/common-bot-env';
export { BotStartupError } from './errors';
export type { IntentName } from './discord/discord-service';
export { attachDiscordFeatures, prepareDiscordFeatures } from './wiring';
export type {
  AttachedDiscordFeatures,
  DiscordFeatures,
  PreparedDiscordFeatures,
} from './wiring';
export { createModuleHost, ModuleHost } from './module-host';

// Fachada del sistema de módulos.
export { defineModule } from '@framework/modules';
export { guildRegistryModule, userRegistryModule } from '@framework/modules';
export { createGuildRegistryStore, createUserRegistryStore } from '@framework/modules';
export type {
  GuildRegistryConfig,
  GuildRegistro,
  GuildRow,
  ResumenSincronizacion,
  ResultadoRegistro,
  UserRegistryConfig,
  UserRegistro,
  UserRow,
  UserGuildRegistro,
  UserGuildRow,
  ResumenSincronizacionUsuarios,
} from '@framework/modules';
export { compararVersiones, parsearVersion, versionSatisface } from '@framework/modules';
export { resolveModules } from '@framework/modules';
export { ServiceRegistry } from '@framework/modules';
export { createModuleManager, ModuleManager } from '@framework/modules';
export type { ModuleManagerConfig } from '@framework/modules';
export {
  ModuleDependencyError,
  ModuleLifecycleError,
  ModuleRegistrationError,
  ServiceAccessError,
  ServiceNotFoundError,
} from '@framework/modules';
export type {
  ModuleCapabilities,
  ModuleContext,
  ModuleDefinition,
  ModuleDependency,
  ModuleDiscordAccess,
  ModuleEntry,
  ModuleErrorsView,
  ModuleLimitsView,
  ModuleMetricsView,
  ModulePermissionsView,
  ModuleRegistrations,
  ModuleRunMode,
  ModuleState,
  ModuleTasksView,
  ServiceRegistryView,
} from '@framework/modules';

// Fachadas transversales: planificador, límites, métricas y errores.
export { defineTask } from '@framework/scheduler';
export { createScheduler, Scheduler } from '@framework/scheduler';
export { siguienteEjecucion, validarCron } from '@framework/scheduler';
export { SchedulerConfigError, SchedulerError, TaskRegistrationError } from '@framework/scheduler';
export type { RunLock, SchedulerOptions, TaskContext, TaskDefinition, TaskExecutionInfo, TaskErrorInfo, TaskSchedule, TaskState } from '@framework/scheduler';

export { createCooldownManager, CooldownManager } from '@framework/limits';
export { createRateLimiter, RateLimiter } from '@framework/limits';
export { createMemoryLimitsStorage, createRedisLimitsStorage } from '@framework/limits';
export { createCooldownMiddleware, createRateLimitMiddleware } from '@framework/limits';
export { LimitsConfigError, LimitsError, LimitsStorageError } from '@framework/limits';
export {
  formatarDuracion,
  mensajeCooldown,
  mensajeRateLimit,
  validarCooldownPolicy,
  validarRateLimitPolicy,
} from '@framework/limits';
export type {
  ActionDescriptor,
  CooldownPolicy,
  CooldownResult,
  LimitScope,
  RateLimitAlgorithm,
  RateLimitPolicy,
  RateLimitResult,
  StorageFailureAction,
} from '@framework/limits';
export type { LimitsGate } from '@framework/limits';
export type { RedisEvalClient } from '@framework/limits';

export { createMetricsRegistry, MetricsRegistry } from '@framework/metrics';
export { MetricsCardinalityError, MetricsError, MetricsLabelError, MetricsNameError } from '@framework/metrics';
export type {
  Counter,
  DurationObserver,
  DurationSnapshot,
  Gauge,
  MetricSnapshot,
  MetricLabels,
  MetricsRegistryOptions,
} from '@framework/metrics';

export { createErrorManager, ErrorManager } from './error-manager';
export { classifyError, describeError } from '@framework/shared';
export type { ErrorCategory, ErrorClassification, ErrorContext, ErrorReport, ErrorSeverity } from '@framework/shared';

// Fachada pública del framework: reexporta la API de los paquetes base
// para que las aplicaciones solo necesiten depender de @framework/core.
export {
  boolean,
  number,
  object,
  oneOf,
  secret,
  string,
  url,
  validateObject,
  validateOrThrow,
} from '@framework/validation';
export type {
  BooleanFieldOptions,
  EnumFieldOptions,
  FieldIssue,
  FieldSpec,
  InferOutput,
  NumberFieldOptions,
  ObjectFields,
  ObjectSchema,
  Presence,
  SecretFieldOptions,
  StringFieldOptions,
  ValidationResult,
  UrlFieldOptions,
} from '@framework/validation';
export { ConfigValidationError } from '@framework/validation';
export { createLogger } from '@framework/logger';
export type { LogFormat, Logger, LoggerConfig, LogSink, LogLevel } from '@framework/logger';
export { createDatabaseService, DatabaseService } from '@framework/database';
export type {
  DatabaseClient,
  DatabaseServiceConfig,
  IsolationLevel,
  TransactionClient,
  TransactionOptions,
} from '@framework/database';
export { RepositoryBase } from '@framework/database';
export { createPrismaPermissionStore, PrismaPermissionStore } from '@framework/database';
export type {
  PermissionModelClient,
  PrismaPermissionStoreConfig,
  FrameworkRoleRow,
  FrameworkRoleAssignmentRow,
  FrameworkUserGrantRow,
} from '@framework/database';
export { createCacheService, CacheService } from '@framework/cache';
export type { CacheServiceConfig } from '@framework/cache';
export { createCacheApi } from '@framework/cache';
export type { CacheApi, CachedOptions } from '@framework/cache';
export { applyEnvVars, errorMessage, readEnvFile } from '@framework/shared';
export type { HealthReport, ServiceLifecycle } from '@framework/shared';

// Fachada de los paquetes de comandos, eventos e interacciones.
export { defineCommand } from '@framework/commands';
export { CommandRegistrationError, UnknownSubcommandError } from '@framework/commands';
export { CommandRegistry, createCommandRegistry } from '@framework/commands';
export { createCommandDispatcher, CommandDispatcher } from '@framework/commands';
export type { CommandContext, CommandDefinition, CommandDispatcherOptions, CommandExecutor, CommandResult, CommandPolicy, DispatchObservation } from '@framework/commands';
export type { SubcommandGroupMap, SubcommandMap } from '@framework/commands';

export { defineEvent } from '@framework/events';
export { EventRegistrationError } from '@framework/events';
export { createEventRegistry, EventRegistry } from '@framework/events';
export { createEventManager, EventManager } from '@framework/events';
export type { EventContext, EventDefinition, EventManagerOptions, EventName, EventObservation } from '@framework/events';

export { buildCustomId, parseCustomId } from '@framework/interactions';
export type { CustomIdInput, CustomIdError, ParsedCustomId } from '@framework/interactions';
export { createResponder } from '@framework/interactions';
export type { Responder, RespondableInteraction } from '@framework/interactions';
export { InteractionRegistrationError, InteractionStateError } from '@framework/interactions';
export { defineButtonHandler, defineModalHandler, defineSelectHandler } from '@framework/interactions';
export { createInteractionRouter, InteractionRouter } from '@framework/interactions';
export type {
  ButtonContext,
  ButtonHandler,
  HandlerAccessOptions,
  HandlerPolicy,
  InteractionHandlerDefinition,
  InteractionKind,
  InteractionResult,
  InteractionRouterOptions,
  InteractionObservation,
  ModalContext,
  ModalHandler,
  SelectMenuContext,
  SelectMenuHandler,
  UnknownInteractionHandler,
} from '@framework/interactions';

// Fachada de los paquetes de permisos y middleware.
export { defineRole, assertPermisoValido } from '@framework/permissions';
export { PermissionRegistrationError } from '@framework/permissions';
export { createMemoryPermissionProvider, MemoryPermissionProvider } from '@framework/permissions';
export type { MemoryPermissionProviderConfig, RoleAssignment } from '@framework/permissions';
export { createPersistentPermissionProvider, PersistentPermissionProvider } from '@framework/permissions';
export type { GrantsCache, PersistentPermissionProviderConfig } from '@framework/permissions';
export type { PermissionStore, RoleAssignmentInput, RoleSource, UserGrantInput } from '@framework/permissions';
export { createPermissionManager, PermissionManager } from '@framework/permissions';
export type { PermissionManagerConfig } from '@framework/permissions';
export type {
  AuthorizationDecision,
  AuthorizationOutcome,
  AuthorizationRequest,
  Authorizer,
  PermissionGrant,
  PermissionProvider,
  PermissionQuery,
  PermissionRequirements,
  PermissionsInput,
  RoleDefinition,
} from '@framework/permissions';

export { defineMiddleware } from '@framework/middleware';
export { createMiddlewareChain, MiddlewareChain } from '@framework/middleware';
export { MiddlewareDefinitionError } from '@framework/middleware';
export type { ActionContext, ActionInfo, ActionSource, MiddlewareContext, MiddlewareDefinition } from '@framework/middleware';

// Validación de datos (entradas no confiables).
export { s } from '@framework/validation';
export type { DataValidationResult, DataIssue, Validator } from '@framework/validation';

