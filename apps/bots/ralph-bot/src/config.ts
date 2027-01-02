import {
  createCacheService,
  createDatabaseService,
  defineBot,
  defineRole,
  type BotPermissionsConfig,
  type BotServices,
  type CacheApi,
  type CommandSyncOptions,
  type Logger,
} from '@framework/core';
import { crearObtenerRolesPorRest, crearProveedorPermisosRalph, type ProveedorPermisosRalph } from './proveedor-permisos';
import { guildRegistryModule, userRegistryModule } from '@framework/core';
import { mensajeCreateListener } from './eventos/mensajes';
import { miembroAddListener } from './eventos/membresia';
import { RepositorioAlertas } from './persistencia/repositorio-alertas';
import { RepositorioEmergencia } from './persistencia/repositorio-emergencia';
import { VentanasProteccion } from './proteccion/ventanas';
import { RepositorioCasos } from './persistencia/repositorio-casos';
import { RepositorioConfig } from './persistencia/repositorio-config';
import { instalarDependencias } from './dependencias';
import { PrismaClient } from './generated/prisma';
import { envSchema } from './env-schema';
import { comandosRalph } from './comandos';
import { interaccionesRalph } from './interacciones';

/**
 * Permisos por nivel de Ralph. La autorización real la decide el proveedor a
 * partir de los roles del servidor mapeados en la configuración: ningún
 * permiso nativo de Discord concede nivel por sí mismo (fail-closed).
 */
const ROL_ADMIN = defineRole({
  id: 'ralph-admin',
  priority: 300,
  permissions: [
    'ralph.config', 'ralph.ban', 'ralph.unban', 'ralph.kick', 'ralph.timeout', 'ralph.untimeout',
    'ralph.warn', 'ralph.clearwarnings', 'ralph.warnings', 'ralph.purge', 'ralph.slowmode',
    'ralph.lock', 'ralph.unlock', 'ralph.emergencia', 'ralph.alertas',
  ],
});
const ROL_MODERADOR = defineRole({
  id: 'ralph-moderador',
  priority: 200,
  permissions: [
    'ralph.ban', 'ralph.unban', 'ralph.kick', 'ralph.timeout', 'ralph.untimeout', 'ralph.warn',
    'ralph.clearwarnings', 'ralph.warnings', 'ralph.purge', 'ralph.slowmode', 'ralph.lock',
    'ralph.unlock', 'ralph.alertas',
  ],
});
const ROL_AYUDANTE = defineRole({ id: 'ralph-ayudante', priority: 100, permissions: ['ralph.warn', 'ralph.warnings'] });

/** Roles de Ralph por nivel: única definición, compartida por el bot y las pruebas. */
export const ROLES_RALPH: readonly ReturnType<typeof defineRole>[] = [ROL_ADMIN, ROL_MODERADOR, ROL_AYUDANTE];

/** Ámbito de sincronización (bulk overwrite) según variables de Ralph. */
function sincronizacion(guildDev?: string, desactivar?: string): CommandSyncOptions {
  if (desactivar === 'false') {
    return { scope: 'off' };
  }
  const guild = guildDev?.trim();
  return guild !== undefined && guild !== '' ? { scope: 'guild', guildId: guild } : { scope: 'global' };
}

// Referencia capturada por la fábrica de servicios para compartir el proveedor
// con la fábrica de permisos (una sola instancia por bot).
let proveedorRalph: ProveedorPermisosRalph | undefined;

/** Configuración estructural de Ralph. Secretos en .env. */
export const botDefinition = defineBot({
  id: 'ralph-bot',
  name: 'Ralph',
  description: 'Bot de moderación y seguridad sobre el framework.',
  envSchema,
  // MessageContent y GuildMembers son intents PRIVILEGIADOS de Discord: hay
  // que habilitarlos en el portal de desarrolladores. Sin MessageContent los
  // filtros no ven el contenido (solo funciona el flood por recuento); sin
  // GuildMembers no llegan incorporaciones (anti-raid inerte).
  intents: ['Guilds', 'GuildMessages', 'MessageContent', 'GuildMembers'],
  events: [mensajeCreateListener, miembroAddListener],
  modules: [
    // Guild Registry del framework: activado por defecto, configurable por
    // bot (enabled: false ⇒ sin listeners ni escrituras).
    { module: guildRegistryModule, config: { enabled: true } },
    // User Registry: DESACTIVADO por defecto (regla del módulo); Ralph lo
    // activa explícitamente para registrar usuarios y pertenencias.
    { module: userRegistryModule, config: { enabled: true } },
  ],
  commands: comandosRalph,
  interactionHandlers: interaccionesRalph,
  // Evaluado tras aplicar el .env (index.ts importa la definición tarde):
  // guild para desarrollo, global en producción, off si se desactiva.
  commandSync: sincronizacion(process.env.RALPH_DEV_GUILD_ID, process.env.RALPH_SYNC_COMMANDS),
  logging: { level: 'info', format: 'pretty' },
  services: ({ env, logger }): BotServices => {
    if (env.DATABASE_URL === undefined) {
      throw new Error('Ralph requiere DATABASE_URL: toda la moderación es persistente (casos, configuración y auditoría).');
    }
    const database = createDatabaseService({
      url: env.DATABASE_URL,
      logger: logger.child('database'),
      createClient: (url) => new PrismaClient({ datasources: { db: { url } } }),
    });
    const services: BotServices = { database };
    let cache: CacheApi | undefined;
    if (env.REDIS_URL !== undefined) {
      const servicioCache = createCacheService({ url: env.REDIS_URL, prefix: 'ralph-bot:', logger: logger.child('cache') });
      services.cache = servicioCache;
      cache = servicioCache.api();
    }
    const loggerRef: Logger = logger;
    proveedorRalph = crearProveedorPermisosRalph({
      database,
      obtenerRoles: crearObtenerRolesPorRest(env.DISCORD_TOKEN ?? ''),
      logger: loggerRef,
    });
    instalarDependencias({
      database,
      reposCasos: new RepositorioCasos(database),
      reposConfig: new RepositorioConfig(database),
      reposAlertas: new RepositorioAlertas(database),
      reposEmergencia: new RepositorioEmergencia(database),
      ventanas: new VentanasProteccion(),
      proveedor: proveedorRalph,
      logger: loggerRef,
      cache,
    });
    return services;
  },
  permissions: (): BotPermissionsConfig => ({
    provider: proveedorRalph!,
    roles: [...ROLES_RALPH],
  }),
});
