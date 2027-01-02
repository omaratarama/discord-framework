import { vi, type Mock } from 'vitest';
import type { Guild, GuildMember } from 'discord.js';
import { createDatabaseService, createLogger, type DatabaseService, type Logger } from '@framework/core';
import { createPermissionManager, type Authorizer } from '@framework/core';
import { crearProveedorPermisosRalph } from '../src/proveedor-permisos';
import { instalarDependencias } from '../src/dependencias';
import { RepositorioCasos } from '../src/persistencia/repositorio-casos';
import { RepositorioConfig } from '../src/persistencia/repositorio-config';
import { RepositorioAlertas } from '../src/persistencia/repositorio-alertas';
import { RepositorioEmergencia } from '../src/persistencia/repositorio-emergencia';
import { VentanasProteccion } from '../src/proteccion/ventanas';
import { PrismaClient } from '../src/generated/prisma';
import type { ConfigRalph } from '../src/tipos';
import { ROLES_RALPH } from '../src/config';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
export const URL_RALPH = 'postgresql://bot:bot@127.0.0.1:5432/bot_ralph';

/** Instalación de Ralph contra la base real, con roles inyectables por mapa. */
export interface BaseRalph {
  readonly database: DatabaseService<PrismaClient>;
  readonly reposCasos: RepositorioCasos;
  readonly reposConfig: RepositorioConfig;
  readonly reposAlertas: RepositorioAlertas;
  readonly reposEmergencia: RepositorioEmergencia;
  readonly ventanas: VentanasProteccion;
  readonly proveedor: ReturnType<typeof crearProveedorPermisosRalph>;
  readonly rolesMiembro: Map<string, string[]>;
}

export async function baseRalph(): Promise<BaseRalph> {
  const cliente = new PrismaClient({ datasources: { db: { url: URL_RALPH } } });
  const database = createDatabaseService({ url: URL_RALPH, logger, createClient: () => cliente });
  await database.start();
  const rolesMiembro = new Map<string, string[]>();
  const proveedor = crearProveedorPermisosRalph({
    database,
    obtenerRoles: async (guildId, userId) => rolesMiembro.get(`${guildId}:${userId}`) ?? null,
    logger,
  });
  const reposCasos = new RepositorioCasos(database);
  const reposConfig = new RepositorioConfig(database);
  const reposAlertas = new RepositorioAlertas(database);
  const reposEmergencia = new RepositorioEmergencia(database);
  const ventanas = new VentanasProteccion();
  instalarDependencias({ database, reposCasos, reposConfig, reposAlertas, reposEmergencia, ventanas, proveedor, logger, cache: undefined });
  return { database, reposCasos, reposConfig, reposAlertas, reposEmergencia, ventanas, proveedor, rolesMiembro };
}

/** Miembro simulado con jerarquía y sanciones grabables. */
export function miembroFake(
  id: string,
  opciones: { bot?: boolean; roles?: string[]; posicion?: number; kickFalla?: boolean } = {},
): GuildMember {
  const roles = opciones.roles ?? [];
  return {
    id,
    user: { id, bot: opciones.bot ?? false, tag: `${id}#0000` },
    roles: { cache: new Map(roles.map((r) => [r, { id: r }])), highest: { position: opciones.posicion ?? 5 } },
    kick: vi.fn(async () => {
      if (opciones.kickFalla) {
        throw new Error('Missing Permissions');
      }
    }),
    timeout: vi.fn(async () => undefined),
  } as unknown as GuildMember;
}

/** Servidor simulado con moderación grabable. */
export function servidorFake(
  id: string,
  opciones: { ownerId?: string; miembroBot?: GuildMember; miembros?: Record<string, GuildMember>; cliente?: unknown } = {},
): Guild {
  const miembros = opciones.miembros ?? {};
  return {
    id,
    ownerId: opciones.ownerId ?? 'propietario',
    client: opciones.cliente ?? (clienteFake() as never),
    channels: { cache: new Map<string, unknown>() },
    members: {
      me: opciones.miembroBot ?? miembroFake('bot-ralph', { bot: true, posicion: 50, roles: [] }),
      fetch: vi.fn(async (userId: string) => {
        const m = miembros[userId];
        if (m === undefined) {
          throw new Error('Unknown Member');
        }
        return m;
      }),
      ban: vi.fn(async () => undefined),
      fetchMe: vi.fn(async () => opciones.miembroBot ?? miembroFake('bot-ralph', { bot: true, posicion: 50 })),
    },
    bans: { remove: vi.fn(async () => undefined) },
  } as unknown as Guild;
}

/** Interacción de comando simulada con autoridad del servidor incluida. */
export function interaccionAutoridad(
  guildId: string,
  userId: string,
  opciones: { ownerId?: string; permisosNativos?: string[] } = {},
): Record<string, unknown> {
  return {
    guild: servidorFake(guildId, { ownerId: opciones.ownerId, cliente: clienteFake() }),
    guildId,
    memberPermissions: { toArray: () => opciones.permisosNativos ?? [] },
    client: clienteFake(),
    channel: null,
    user: { id: userId, tag: `${userId}#0000` },
    options: {
      getUser: () => null,
      getString: () => null,
      getInteger: () => null,
      getChannel: () => null,
      getSubcommand: () => null,
      getSubcommandGroup: () => null,
    },
  };
}

/** Opciones de interacción simuladas según un mapa de valores. */
export function opcionesFake(valores: Record<string, unknown>): Record<string, Mock> {
  return {
    getUser: vi.fn((nombre: string) => valores[`user:${nombre}`] ?? null),
    getString: vi.fn((nombre: string) => valores[`string:${nombre}`] ?? null),
    getInteger: vi.fn((nombre: string) => valores[`int:${nombre}`] ?? null),
    getChannel: vi.fn((nombre: string) => valores[`channel:${nombre}`] ?? null),
    getSubcommand: vi.fn(() => null),
    getSubcommandGroup: vi.fn(() => null),
  };
}

/** Canal de texto simulado con acciones grabables. */
export function canalFake(id: string, guildId: string, opciones: { borrados?: number; falla?: boolean } = {}): unknown {
  return {
    id,
    guildId,
    type: 0,
    isTextBased: () => true,
    bulkDelete: vi.fn(async () => {
      if (opciones.falla) {
        throw new Error('Missing Permissions');
      }
      return { size: opciones.borrados ?? 10 };
    }),
    setRateLimitPerUser: vi.fn(async () => {
      if (opciones.falla) {
        throw new Error('Missing Permissions');
      }
    }),
    permissionOverwrites: {
      edit: vi.fn(async () => {
        if (opciones.falla) {
          throw new Error('Missing Permissions');
        }
      }),
    },
  };
}

/** Cliente simulado con canal de auditoría opcional. */
export function clienteFake(canal?: unknown): { channels: { fetch: Mock }; on: Mock; once: Mock; off: Mock } {
  const registro: { send: Mock } = canal !== undefined ? (canal as { send: Mock }) : undefined as never;
  return {
    channels: { fetch: vi.fn(async () => registro) },
    on: vi.fn(),
    once: vi.fn(),
    off: vi.fn(),
  };
}

/** Configuración activa de un servidor de prueba. */
export async function configurarServidor(
  reposConfig: RepositorioConfig,
  guildId: string,
  campos: Partial<ConfigRalph> = {},
): Promise<void> {
  await reposConfig.aplicar(guildId, {
    adminRoles: ['rol-admin'],
    moderatorRoles: ['rol-mod'],
    helperRoles: ['rol-ayudante'],
    excludedUsers: [],
    excludedRoles: [],
    excludedChannels: [],
    escalones: [
      { at: 1, action: 'none' },
      { at: 2, action: 'timeout', durationMs: 300_000 },
      { at: 3, action: 'kick' },
    ],
    ...campos,
  });
  await reposConfig.completar(guildId);
}

/** Limpieza de los datos de un servidor de prueba. */
export async function limpiarServidor(base: BaseRalph, guildId: string): Promise<void> {
  const cliente = base.database.getClient();
  await cliente.ralphCase.deleteMany({ where: { guildId } });
  await cliente.ralphCaseCounter.deleteMany({ where: { guildId } });
  await cliente.ralphGuildConfig.deleteMany({ where: { guildId } });
  base.proveedor.invalidar(guildId);
}

/** Instancia única de guildId por prueba para aislamiento total. */
export function guildDePrueba(nombre: string): string {
  return `g-${nombre}-${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
}

export function autorizadorDe(base: BaseRalph): Authorizer {
  const manager = createPermissionManager({ provider: base.proveedor, logger, botId: 'ralph-test' });
  // Los roles reales de Ralph: la misma definición que usa el bot en marcha.
  manager.registerRoles(ROLES_RALPH as never);
  return manager;
}

