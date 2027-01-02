import type { DatabaseClient, DatabaseService } from '@framework/database';

/**
 * Almacén del Guild Registry sobre el modelo `Guild` que cada bot incluye en
 * su propio schema.prisma (fragmento documentado en docs/MIGRATIONS.md). Cada
 * bot registra exclusivamente en su propia base de datos: nunca existe una
 * base compartida entre bots.
 */

/** Fila del modelo Guild tal como la devuelve el cliente Prisma del bot. */
export interface GuildRow {
  readonly id: string;
  readonly name: string;
  readonly icon: string | null;
  readonly ownerId: string | null;
  readonly memberCount: number | null;
  readonly createdAtDiscord: Date | null;
  readonly firstSeenAt: Date;
  readonly lastSeenAt: Date;
  readonly botJoinedAt: Date | null;
  readonly botLeftAt: Date | null;
  readonly isPresent: boolean;
}

/**
 * Datos de un servidor vistos por el registro. `Guild` de discord.js lo
 * satisface; los campos opcionales ausentes (`undefined`) significan
 * «desconocido» y jamás sobrescriben información válida ya almacenada.
 */
export interface GuildRegistro {
  readonly id: string;
  readonly name: string;
  readonly icon?: string | null;
  readonly ownerId?: string | null;
  readonly memberCount?: number | null;
  readonly createdTimestamp?: number | null;
}

/** Resultado de registrar o actualizar un servidor. */
export type ResultadoRegistro = 'nuevo' | 'reingreso' | 'actualizacion';

/** Resumen de una sincronización completa al arrancar. */
export interface ResumenSincronizacion {
  readonly nuevos: number;
  readonly reingresos: number;
  readonly actualizados: number;
  readonly marcadosAusentes: number;
}

interface DatosAlta {
  readonly id: string;
  readonly name: string;
  readonly icon: string | null;
  readonly ownerId: string | null;
  readonly memberCount: number | null;
  readonly createdAtDiscord: Date | null;
  readonly firstSeenAt: Date;
  readonly lastSeenAt: Date;
  readonly botJoinedAt: Date;
  readonly botLeftAt: null;
  readonly isPresent: true;
}

/** Cambios parciales: solo los campos con valor conocido se escriben. */
interface DatosCambio {
  name?: string;
  icon?: string | null;
  ownerId?: string | null;
  memberCount?: number | null;
  createdAtDiscord?: Date | null;
  lastSeenAt?: Date;
  botJoinedAt?: Date;
  botLeftAt?: Date | null;
  isPresent?: boolean;
}

/**
 * Subconjunto estructural del cliente Prisma de un bot que incluye el modelo
 * `Guild`. El cliente generado de cada bot lo satisface cuando copia el
 * fragmento de esquema documentado en docs/MIGRATIONS.md.
 */
export interface GuildModelClient {
  readonly guild: {
    findUnique(args: { where: { id: string } }): Promise<GuildRow | null>;
    findMany(args: { where: { isPresent: boolean }; select: { id: true } }): Promise<readonly { id: string }[]>;
    findMany(args: { take: number }): Promise<readonly GuildRow[]>;
    create(args: { data: DatosAlta }): Promise<GuildRow>;
    update(args: { where: { id: string }; data: DatosCambio }): Promise<GuildRow>;
  };
}

/** Extrae los campos conocidos de un registro (sin tocar los ausentes). */
function camposConocidos(registro: GuildRegistro): DatosCambio {
  const cambios: DatosCambio = { name: registro.name, lastSeenAt: new Date() };
  if (registro.icon !== undefined) cambios.icon = registro.icon;
  if (registro.ownerId !== undefined) cambios.ownerId = registro.ownerId;
  if (registro.memberCount !== undefined) cambios.memberCount = registro.memberCount;
  if (registro.createdTimestamp !== undefined) {
    cambios.createdAtDiscord = registro.createdTimestamp === null ? null : new Date(registro.createdTimestamp);
  }
  return cambios;
}

/**
 * Registro de servidores de un bot: altas idempotentes, actualizaciones que
 * no pisan datos válidos con valores ausentes y salidas que conservan la
 * fila (el historial nunca se borra automáticamente).
 */
export class GuildRegistryStore {
  constructor(private readonly database: DatabaseService<DatabaseClient>) {}

  /**
   * Alta o reactivación de un servidor. Resistente a eventos duplicados:
   * un alta repetida sobre un servidor ya presente solo refresca los datos
   * y la marca de tiempo de última vista, sin reescribir `botJoinedAt`.
   */
  async registrarOActualizar(registro: GuildRegistro): Promise<ResultadoRegistro> {
    const cliente = this.cliente();
    const existente = await cliente.guild.findUnique({ where: { id: registro.id } });
    if (existente === null) {
      const ahora = new Date();
      await cliente.guild.create({
        data: {
          id: registro.id,
          name: registro.name,
          icon: registro.icon ?? null,
          ownerId: registro.ownerId ?? null,
          memberCount: registro.memberCount ?? null,
          createdAtDiscord: registro.createdTimestamp != null ? new Date(registro.createdTimestamp) : null,
          firstSeenAt: ahora,
          lastSeenAt: ahora,
          botJoinedAt: ahora,
          botLeftAt: null,
          isPresent: true,
        },
      });
      return 'nuevo';
    }
    if (!existente.isPresent) {
      await cliente.guild.update({
        where: { id: registro.id },
        data: { ...camposConocidos(registro), botJoinedAt: new Date(), botLeftAt: null, isPresent: true },
      });
      return 'reingreso';
    }
    await cliente.guild.update({
      where: { id: registro.id },
      data: camposConocidos(registro),
    });
    return 'actualizacion';
  }

  /**
   * Actualización por cambio notificado por Discord (guildUpdate): solo se
   * escriben los campos con valor conocido; nunca se pisa información válida
   * con valores ausentes.
   */
  async actualizarDatos(registro: GuildRegistro): Promise<boolean> {
    const existente = await this.cliente().guild.findUnique({ where: { id: registro.id } });
    if (existente === null) {
      // Cambio de un servidor que el registro aún no conoce: se da de alta.
      await this.registrarOActualizar(registro);
      return true;
    }
    await this.cliente().guild.update({ where: { id: registro.id }, data: camposConocidos(registro) });
    return true;
  }

  /**
   * Salida del bot del servidor: la fila se CONSERVA (nunca se elimina),
   * marcando `isPresent=false` y la fecha de salida. Idempotente.
   */
  async registrarSalida(guildId: string): Promise<boolean> {
    const existente = await this.cliente().guild.findUnique({ where: { id: guildId } });
    if (existente === null || !existente.isPresent) {
      return false; // Sin fila o ya ausente: nada que cambiar.
    }
    await this.cliente().guild.update({
      where: { id: guildId },
      data: { isPresent: false, botLeftAt: new Date(), lastSeenAt: new Date() },
    });
    return true;
  }

  /**
   * Sincronización al arrancar: registra/actualiza los servidores de la
   * sesión y marca como ausentes los registros presentes que ya no están,
   * sin eliminar nada. Devuelve el resumen para el registro de auditoría.
   */
  async sincronizar(registros: readonly GuildRegistro[]): Promise<ResumenSincronizacion> {
    const acumulado = { nuevos: 0, reingresos: 0, actualizados: 0, marcadosAusentes: 0 };
    const presentes = new Set<string>();
    for (const registro of registros) {
      presentes.add(registro.id);
      const resultado = await this.registrarOActualizar(registro);
      if (resultado === 'nuevo') acumulado.nuevos += 1;
      else if (resultado === 'reingreso') acumulado.reingresos += 1;
      else acumulado.actualizados += 1;
    }
    const filas = await this.cliente().guild.findMany({ where: { isPresent: true }, select: { id: true } });
    for (const fila of filas) {
      if (!presentes.has(fila.id)) {
        const cambio = await this.registrarSalida(fila.id);
        if (cambio) acumulado.marcadosAusentes += 1;
      }
    }
    return acumulado;
  }

  /** Lectura de un registro (diagnóstico y pruebas). */
  async leer(guildId: string): Promise<GuildRow | null> {
    return this.cliente().guild.findUnique({ where: { id: guildId } });
  }

  /** Sonda de disponibilidad del modelo Guild (una fila como máximo). */
  async sondear(): Promise<boolean> {
    const filas = await this.cliente().guild.findMany({ take: 1 });
    return filas !== undefined;
  }

  private cliente(): GuildModelClient {
    return this.database.getClient() as unknown as GuildModelClient;
  }
}

/** Crea el almacén del registro sobre el servicio de base de datos del bot. */
export function createGuildRegistryStore(database: DatabaseService<DatabaseClient>): GuildRegistryStore {
  return new GuildRegistryStore(database);
}
