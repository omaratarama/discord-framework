import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import type { DatabaseService, PermissionGrant, PermissionProvider, PermissionQuery } from '@framework/core';
import { REST, Routes } from 'discord.js';
import type { PrismaClient } from './generated/prisma';
import type { ConfigRalph, NivelRalph } from './tipos';
import { PROTECCION_DESACTIVADA } from './proteccion/tipos';

/** Función que resuelve los roles reales de Discord del miembro (REST). */
export type ObtenerRoles = (guildId: string, userId: string) => Promise<string[] | null>;

/** TTL del antememoria de roles y configuración: los cambios tardan poco en verse. */
const TTL_MS = 10_000;

interface EntradaCache<T> {
  readonly valor: T;
  readonly momento: number;
}

/**
 * Proveedor de permisos de Ralph: la autorización se decide por los roles
 * reales del servidor mapeados a niveles de Ralph en la configuración del
 * servidor — nunca por permisos nativos de Discord. Sin configuración
 * completa, sin miembro o ante fallo de red: sin concesiones (fail-closed,
 * heredado del evaluador del framework).
 */
export class ProveedorPermisosRalph implements PermissionProvider {
  private readonly cacheRoles = new Map<string, EntradaCache<string[]>>();
  private readonly cacheConfig = new Map<string, EntradaCache<ConfigRalph | null>>();

  constructor(
    private readonly database: DatabaseService<PrismaClient>,
    private readonly obtenerRoles: ObtenerRoles,
    private readonly logger: Logger,
  ) {}

  async getGrants(query: PermissionQuery): Promise<readonly PermissionGrant[]> {
    const guildId = query.guildId;
    if (guildId === null || guildId === undefined || query.userId === '') {
      return []; // Sin servidor no hay roles de Ralph que evaluar.
    }
    // Autoridad NATIVA, siempre vigente y sin configuración previa:
    // el propietario del servidor y los miembros con el permiso nativo
    // Administrator de Discord son Administradores de Ralph. Se comprueba en
    // tiempo de ejecución (un cambio de propietario o de permisos surte
    // efecto de inmediato) y nunca se persiste.
    const esPropietario = query.guildOwnerId === query.userId;
    const esAdminNativo = query.discordPermissions?.includes('Administrator') === true;
    if (esPropietario || esAdminNativo) {
      return [{ permission: 'role:ralph-admin', allowed: true }];
    }
    const config = await this.config(guildId);
    if (config === null || !config.setupComplete) {
      return []; // Sin autoridad nativa y sin configurar: nadie autorizado.
    }
    const roles = await this.roles(guildId, query.userId);
    if (roles === null) {
      return []; // Miembro irre recuperable: denegación por defecto.
    }
    const grants: PermissionGrant[] = [];
    if (roles.some((rol) => config.adminRoles.includes(rol))) {
      grants.push({ permission: 'role:ralph-admin', allowed: true });
    }
    if (roles.some((rol) => config.moderatorRoles.includes(rol))) {
      grants.push({ permission: 'role:ralph-moderador', allowed: true });
    }
    if (roles.some((rol) => config.helperRoles.includes(rol))) {
      grants.push({ permission: 'role:ralph-ayudante', allowed: true });
    }
    return grants;
  }

  /** Nivel efectivo del usuario en el servidor (para /help y mensajes claros). */
  async nivelDe(guildId: string, userId: string): Promise<NivelRalph | 'ninguno'> {
    const grants = await this.getGrants({ userId, guildId });
    return this.nivelDeGrants(grants);
  }

  /** Nivel a partir de concesiones ya resueltas (p. ej. con datos de interacción). */
  nivelDeGrants(grants: readonly PermissionGrant[]): NivelRalph | 'ninguno' {
    if (grants.some((g) => g.permission === 'role:ralph-admin')) return 'admin';
    if (grants.some((g) => g.permission === 'role:ralph-moderador')) return 'moderador';
    if (grants.some((g) => g.permission === 'role:ralph-ayudante')) return 'ayudante';
    return 'ninguno';
  }

  /** Concesiones completas de un usuario (incluida la autoridad nativa). */
  async grantsDe(guildId: string, userId: string, entrada: { readonly guildOwnerId?: string; readonly discordPermissions?: readonly string[] } = {}): Promise<readonly PermissionGrant[]> {
    return this.getGrants({
      userId,
      guildId,
      ...(entrada.guildOwnerId !== undefined ? { guildOwnerId: entrada.guildOwnerId } : {}),
      ...(entrada.discordPermissions !== undefined ? { discordPermissions: entrada.discordPermissions } : {}),
    });
  }

  /** Invalida la antememoria tras cambios de configuración (inmediato). */
  invalidar(guildId: string): void {
    this.cacheConfig.delete(guildId);
    this.cacheRoles.clear();
  }

  private async config(guildId: string): Promise<ConfigRalph | null> {
    const enCache = this.cacheConfig.get(guildId);
    if (enCache !== undefined && Date.now() - enCache.momento < TTL_MS) {
      return enCache.valor;
    }
    try {
      const fila = await this.database.getClient().ralphGuildConfig.findUnique({ where: { guildId } });
      const valor =
        fila === null
          ? null
          : ({
              guildId: fila.guildId,
              adminRoles: fila.adminRoles,
              moderatorRoles: fila.moderatorRoles,
              helperRoles: fila.helperRoles,
              logChannelId: fila.logChannelId,
              excludedUsers: fila.excludedUsers,
              excludedRoles: fila.excludedRoles,
              excludedChannels: fila.excludedChannels,
              escalones: fila.escalation as unknown as ConfigRalph['escalones'],
              // Para decisiones de autorización no se necesita la protección:
              // el motor siempre la lee validada desde RepositorioConfig.
              protection: PROTECCION_DESACTIVADA,
              setupComplete: fila.setupComplete,
            } satisfies ConfigRalph);
      this.cacheConfig.set(guildId, { valor, momento: Date.now() });
      return valor;
    } catch (error) {
      this.logger.error(`No se pudo leer la configuración de '${guildId}': ${errorMessage(error)}`);
      return null; // Fail-closed ante fallo de base de datos.
    }
  }

  private async roles(guildId: string, userId: string): Promise<string[] | null> {
    const clave = `${guildId}:${userId}`;
    const enCache = this.cacheRoles.get(clave);
    if (enCache !== undefined && Date.now() - enCache.momento < TTL_MS) {
      return enCache.valor;
    }
    try {
      const roles = await this.obtenerRoles(guildId, userId);
      if (roles !== null) {
        this.cacheRoles.set(clave, { valor: roles, momento: Date.now() });
      }
      return roles;
    } catch (error) {
      this.logger.error(`No se pudieron consultar los roles de '${userId}' en '${guildId}': ${errorMessage(error)}`);
      return null; // Fail-closed: sin datos no hay concesión.
    }
  }
}

/** Crea el proveedor de Ralph sobre la base del bot y la consulta de roles. */
export function crearProveedorPermisosRalph(opciones: {
  readonly database: DatabaseService<PrismaClient>;
  readonly obtenerRoles: ObtenerRoles;
  readonly logger: Logger;
}): ProveedorPermisosRalph {
  return new ProveedorPermisosRalph(opciones.database, opciones.obtenerRoles, opciones.logger);
}

/**
 * Consulta de roles por REST de Discord: GET /guilds/{g}/members/{u}.
 * Requiere el token del bot; se inyecta como dependencia para las pruebas.
 */
export function crearObtenerRolesPorRest(token: string): ObtenerRoles {
  const rest = new REST({ version: '10' }).setToken(token);
  return async (guildId, userId) => {
    const miembro = (await rest.get(Routes.guildMember(guildId, userId))) as { roles?: string[] };
    return miembro?.roles ?? null;
  };
}
