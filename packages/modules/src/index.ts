export { defineModule } from './define';
export { compararVersiones, parsearVersion, versionSatisface } from './semver';
export { resolveModules } from './resolver';
export { ServiceRegistry } from './services';
export type { ServiceRegistryHooks } from './services';
export { createModuleManager, ModuleManager } from './manager';
export type { ModuleManagerConfig } from './manager';
export {
  ModuleDependencyError,
  ModuleLifecycleError,
  ModuleRegistrationError,
  ServiceAccessError,
  ServiceNotFoundError,
} from './errors';
export type {
  ModuleErrorsView,
  ModuleLimitsView,
  ModuleMetricsView,
  ModuleTasksView,
} from './types';
export type {
  CommandRegistrationView,
  EventRegistrationView,
  InteractionRegistrationView,
  MiddlewareRegistrationView,
  ModuleCapabilities,
  ModuleContext,
  ModuleDefinition,
  ModuleDependency,
  ModuleDiscordAccess,
  ModuleEntry,
  ModulePermissionsView,
  ModuleRegistrations,
  ModuleRunMode,
  ModuleState,
  ServiceRegistryView,
} from './types';

// Guild Registry: módulo reutilizable de registro de servidores por bot.
export { guildRegistryModule } from './guild-registry/module';
export type { GuildRegistryConfig } from './guild-registry/module';
export { createGuildRegistryStore, GuildRegistryStore } from './guild-registry/store';
export type {
  GuildRegistro,
  GuildRow,
  ResumenSincronizacion,
  ResultadoRegistro,
} from './guild-registry/store';

// User Registry: módulo reutilizable de registro global de usuarios por bot.
export { userRegistryModule } from './user-registry/module';
export type { UserRegistryConfig } from './user-registry/module';
export { createUserRegistryStore, UserRegistryStore } from './user-registry/store';
export type {
  UserRegistro,
  UserRow,
  UserGuildRegistro,
  UserGuildRow,
  ResumenSincronizacionUsuarios,
} from './user-registry/store';
