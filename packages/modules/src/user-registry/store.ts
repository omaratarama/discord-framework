import type { DatabaseClient, DatabaseService } from '@framework/database';

/**
 * Almacén del User Registry sobre los modelos `User` y `UserGuild` que cada
 * bot incluye en su propio schema.prisma (fragmento documentado en
 * docs/MIGRATIONS.md). Cada bot mantiene su registro en su propia base de
 * datos: nunca se comparten usuarios entre bots.
 */

/** Fila del modelo User (registro global del usuario en la base del bot). */
export interface UserRow {
  readonly id: string;
  readonly username: string | null;
  readonly globalName: string | null;
  readonly discriminator: string | null;
  readonly avatar: string | null;
  readonly isBot: boolean;
  readonly firstSeenAt: Date;
  readonly lastSeenAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Fila del modelo UserGuild (pertenencia a un servidor, con historial). */
export interface UserGuildRow {
  readonly userId: string;
  readonly guildId: string;
  readonly nickname: string | null;
  readonly joinedAtDiscord: Date | null;
  readonly firstSeenAt: Date;
  readonly lastSeenAt: Date;
  readonly isPresent: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Datos globales de un usuario vistos por el registro. */
export interface UserRegistro {
  readonly id: string;
  readonly username?: string | null;
  readonly globalName?: string | null;
  readonly discriminator?: string | null;
  readonly avatar?: string | null;
  readonly isBot?: boolean;
}

/** Datos de la pertenencia a un servidor. */
export interface UserGuildRegistro {
  readonly userId: string;
  readonly guildId: string;
  readonly nickname?: string | null;
  /** joinedAt del miembro, si es conocible (segundos→Date en ms). */
  readonly joinedAtDiscord?: Date | null;
}

/** Resumen de una sincronización. */
export interface ResumenSincronizacionUsuarios {
  readonly nuevos: number;
  readonly actualizados: number;
  readonly reingresos: number;
  readonly salidas: number;
}

/**
 * Subconjunto estructural del cliente Prisma de un bot que incluye los
 * modelos `User` y `UserGuild`.
 */
export interface UserModelClient {
  readonly user: {
    findUnique(args: { where: { id: string } }): Promise<UserRow | null>;
    findMany(args: { take: number }): Promise<readonly UserRow[]>;
    upsert(args: {
      where: { id: string };
      create: { id: string; username: string | null; globalName: string | null; discriminator: string | null; avatar: string | null; isBot: boolean };
      update: Record<string, unknown>;
    }): Promise<UserRow>;
    updateMany(args: { where: { id: string }; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
  readonly userGuild: {
    findUnique(args: { where: { userId_guildId: { userId: string; guildId: string } } }): Promise<UserGuildRow | null>;
    findMany(args: { where: { guildId: string }; select: { userId: true } }): Promise<readonly { userId: string }[]>;
    upsert(args: {
      where: { userId_guildId: { userId: string; guildId: string } };
      create: { userId: string; guildId: string; nickname: string | null; joinedAtDiscord: Date | null };
      update: Record<string, unknown>;
    }): Promise<UserGuildRow>;
    updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
}

/** Cambios globales con solo campos conocidos (los ausentes no se pisan). */
function cambiosUser(registro: UserRegistro): Record<string, unknown> {
  const cambios: Record<string, unknown> = { lastSeenAt: new Date() };
  if (registro.username !== undefined) cambios['username'] = registro.username;
  if (registro.globalName !== undefined) cambios['globalName'] = registro.globalName;
  if (registro.discriminator !== undefined) cambios['discriminator'] = registro.discriminator;
  if (registro.avatar !== undefined) cambios['avatar'] = registro.avatar;
  if (registro.isBot !== undefined) cambios['isBot'] = registro.isBot;
  return cambios;
}

/** Cambios de pertenencia con solo campos conocidos. */
function cambiosUserGuild(registro: UserGuildRegistro): Record<string, unknown> {
  const cambios: Record<string, unknown> = { lastSeenAt: new Date() };
  if (registro.nickname !== undefined) cambios['nickname'] = registro.nickname;
  if (registro.joinedAtDiscord !== undefined) cambios['joinedAtDiscord'] = registro.joinedAtDiscord;
  return cambios;
}

/**
 * Registro global de usuarios de un bot: una fila principal por usuario y
 * una relación por (usuario, servidor) con historial de pertenencias. Las
 * operaciones son idempotentes y no pisan información válida con valores
 * ausentes; la salida de un servidor jamás toca el registro global.
 */
export class UserRegistryStore {
  constructor(private readonly database: DatabaseService<DatabaseClient>) {}

  /**
   * Registra o actualiza el usuario global y su pertenencia activa al
   * servidor. Idempotente: reejecutar solo refresca lastSeenAt y los campos
   * con valor conocido.
   */
  async registrarOMiembro(user: UserRegistro, pertenencia: UserGuildRegistro): Promise<void> {
    const cliente = this.cliente();
    await cliente.user.upsert({
      where: { id: user.id },
      create: {
        id: user.id,
        username: user.username ?? null,
        globalName: user.globalName ?? null,
        discriminator: user.discriminator ?? null,
        avatar: user.avatar ?? null,
        isBot: user.isBot ?? false,
      },
      update: cambiosUser(user),
    });
    await cliente.userGuild.upsert({
      where: { userId_guildId: { userId: pertenencia.userId, guildId: pertenencia.guildId } },
      create: {
        userId: pertenencia.userId,
        guildId: pertenencia.guildId,
        nickname: pertenencia.nickname ?? null,
        joinedAtDiscord: pertenencia.joinedAtDiscord ?? null,
      },
      update: { ...cambiosUserGuild(pertenencia), isPresent: true },
    });
  }

  /**
   * Actualiza solo los datos globales del usuario (userUpdate): sin tocar
   * pertenencias ni crear filas nuevas salvo que no existiera.
   */
  async actualizarUsuario(user: UserRegistro): Promise<void> {
    const cliente = this.cliente();
    await cliente.user.upsert({
      where: { id: user.id },
      create: {
        id: user.id,
        username: user.username ?? null,
        globalName: user.globalName ?? null,
        discriminator: user.discriminator ?? null,
        avatar: user.avatar ?? null,
        isBot: user.isBot ?? false,
      },
      update: cambiosUser(user),
    });
  }

  /**
   * Salida del servidor: la pertenencia queda inactiva y se conserva el
   * historial; el registro global del usuario NUNCA se toca (puede seguir
   * en otros servidores). Idempotente.
   */
  async registrarSalida(userId: string, guildId: string): Promise<boolean> {
    const cliente = this.cliente();
    const existente = await cliente.userGuild.findUnique({
      where: { userId_guildId: { userId, guildId } },
    });
    if (existente === null || !existente.isPresent) {
      return false;
    }
    await cliente.userGuild.updateMany({
      where: { userId, guildId },
      data: { isPresent: false, lastSeenAt: new Date() },
    });
    await cliente.user.updateMany({ where: { id: userId }, data: { lastSeenAt: new Date() } });
    return true;
  }

  /**
   * Sincronización de las pertenencias de un servidor al arrancar (o tras
   * reconectar): miembros presentes → pertenencias activas; pertenencias
   * activas que ya no están → marcadas inactivas (sin borrar nada).
   */
  async sincronizarServidor(guildId: string, miembros: readonly UserGuildRegistro[]): Promise<ResumenSincronizacionUsuarios> {
    const resumen = { nuevos: 0, actualizados: 0, reingresos: 0, salidas: 0 };
    const presentes = new Set<string>();
    for (const miembro of miembros) {
      presentes.add(miembro.userId);
      const previa = await this.cliente().userGuild.findUnique({
        where: { userId_guildId: { userId: miembro.userId, guildId } },
      });
      await this.registrarOMiembro(
        { id: miembro.userId, ...(miembro.nickname !== undefined ? {} : {}) },
        miembro,
      );
      if (previa === null) resumen.nuevos += 1;
      else if (!previa.isPresent) resumen.reingresos += 1;
      else resumen.actualizados += 1;
    }
    const activas = await this.cliente().userGuild.findMany({ where: { guildId }, select: { userId: true } });
    for (const fila of activas) {
      if (!presentes.has(fila.userId)) {
        const cambio = await this.registrarSalida(fila.userId, guildId);
        if (cambio) resumen.salidas += 1;
      }
    }
    return resumen;
  }

  async leer(userId: string): Promise<UserRow | null> {
    return this.cliente().user.findUnique({ where: { id: userId } });
  }

  async leerPertenencia(userId: string, guildId: string): Promise<UserGuildRow | null> {
    return this.cliente().userGuild.findUnique({
      where: { userId_guildId: { userId, guildId } },
    });
  }

  /** Sonda de disponibilidad de los modelos (una fila como máximo). */
  async sondear(): Promise<boolean> {
    const filas = await this.cliente().user.findMany({ take: 1 });
    return filas !== undefined;
  }

  private cliente(): UserModelClient {
    return this.database.getClient() as unknown as UserModelClient;
  }
}

/** Crea el almacén sobre el servicio de base de datos del bot. */
export function createUserRegistryStore(database: DatabaseService<DatabaseClient>): UserRegistryStore {
  return new UserRegistryStore(database);
}
