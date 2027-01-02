import type { DatabaseService } from '@framework/core';
import type { PrismaClient } from '../generated/prisma';
import type { CamposConfigurables, ConfigRalph, Escalon } from '../tipos';
import { PROTECCION_DESACTIVADA, validarProteccion, type ConfigProteccion } from '../proteccion/tipos';

/** Políticas iniciales de sanciones progresivas ofrecidas por el asistente. */
export const POLITICAS: Readonly<Record<string, readonly Escalon[]>> = {
  estandar: [
    { at: 1, action: 'none' },
    { at: 2, action: 'timeout', durationMs: 5 * 60_000 },
    { at: 3, action: 'timeout', durationMs: 30 * 60_000 },
    { at: 4, action: 'kick' },
    { at: 5, action: 'ban' },
  ],
  estricta: [
    { at: 1, action: 'timeout', durationMs: 60_000 },
    { at: 2, action: 'timeout', durationMs: 10 * 60_000 },
    { at: 3, action: 'kick' },
    { at: 4, action: 'ban' },
  ],
  ninguna: [{ at: 1, action: 'none' }],
};

const ACCIONES = new Set(['none', 'timeout', 'kick', 'ban']);

/** Convierte y valida la política cruda (JSON de la base o entrada del asistente). */
export function validarEscalones(crudo: unknown, origen: string): readonly Escalon[] {
  if (!Array.isArray(crudo)) {
    throw new Error(`La política de sanciones (${origen}) debe ser una lista de pasos.`);
  }
  if (crudo.length === 0 || crudo.length > 10) {
    throw new Error(`La política de sanciones (${origen}) debe tener entre 1 y 10 pasos.`);
  }
  const escalones: Escalon[] = [];
  for (const paso of crudo) {
    const p = paso as Record<string, unknown>;
    const at = p['at'];
    const action = p['action'];
    if (typeof at !== 'number' || !Number.isInteger(at) || at < 1 || at > 50) {
      throw new Error(`Paso inválido (${origen}): 'advertencias' debe ser un entero 1–50.`);
    }
    if (typeof action !== 'string' || !ACCIONES.has(action)) {
      throw new Error(`Paso inválido (${origen}): acción desconocida '${String(action)}'.`);
    }
    let durationMs: number | undefined;
    if (action === 'timeout') {
      const crudo = p['durationMs'];
      if (typeof crudo !== 'number' || !Number.isFinite(crudo) || crudo <= 0) {
        throw new Error(`Paso inválido (${origen}): 'timeout' exige duración positiva.`);
      }
      durationMs = Math.min(Math.round(crudo), 28 * 86_400_000);
    }
    const escalon: Escalon = { at, action: action as Escalon['action'], ...(durationMs !== undefined ? { durationMs } : {}) };
    escalones.push(escalon);
  }
  if (new Set(escalones.map((e) => e.at)).size !== escalones.length) {
    throw new Error(`Política inválida (${origen}): hay pasos con el mismo número de advertencias.`);
  }
  return [...escalones].sort((a, b) => a.at - b.at);
}

/** Repositorio de configuración de moderación por servidor. */
export class RepositorioConfig {
  constructor(private readonly database: DatabaseService<PrismaClient>) {}

  async leer(guildId: string): Promise<ConfigRalph | null> {
    const fila = await this.database.getClient().ralphGuildConfig.findUnique({ where: { guildId } });
    if (fila === null) {
      return null;
    }
    let escalones: readonly Escalon[];
    try {
      // Una fila a medio configurar (asistente sin terminar) aún no tiene
      // política: se lee como vacía en vez de romper toda consulta del bot.
      escalones = validarEscalones(fila.escalation, 'base de datos');
    } catch {
      escalones = [];
    }
    let protection: ConfigProteccion;
    try {
      // Fail-safe: una configuración de protección ilegible equivale a
      // todos los sistemas desactivados (nunca sanciona por defecto).
      protection = validarProteccion(fila.protection, 'base de datos');
    } catch {
      protection = PROTECCION_DESACTIVADA;
    }
    return {
      guildId: fila.guildId,
      adminRoles: fila.adminRoles,
      moderatorRoles: fila.moderatorRoles,
      helperRoles: fila.helperRoles,
      logChannelId: fila.logChannelId,
      excludedUsers: fila.excludedUsers,
      excludedRoles: fila.excludedRoles,
      excludedChannels: fila.excludedChannels,
      escalones,
      protection,
      setupComplete: fila.setupComplete,
    };
  }

  /** Aplica campos parciales de forma atómica (upsert de una fila). */
  async aplicar(guildId: string, campos: CamposConfigurables): Promise<void> {
    const datos: Record<string, unknown> = {};
    if (campos.adminRoles !== undefined) datos['adminRoles'] = [...campos.adminRoles];
    if (campos.moderatorRoles !== undefined) datos['moderatorRoles'] = [...campos.moderatorRoles];
    if (campos.helperRoles !== undefined) datos['helperRoles'] = [...campos.helperRoles];
    if (campos.logChannelId !== undefined) datos['logChannelId'] = campos.logChannelId;
    if (campos.excludedUsers !== undefined) datos['excludedUsers'] = [...campos.excludedUsers];
    if (campos.excludedRoles !== undefined) datos['excludedRoles'] = [...campos.excludedRoles];
    if (campos.excludedChannels !== undefined) datos['excludedChannels'] = [...campos.excludedChannels];
    if (campos.escalones !== undefined) datos['escalation'] = campos.escalones;
    if (campos.protection !== undefined) datos['protection'] = campos.protection;
    await this.database.getClient().ralphGuildConfig.upsert({
      where: { guildId },
      create: { guildId, ...datos },
      update: datos,
    });
  }

  /** Marca la configuración del servidor como completa y activa. */
  async completar(guildId: string): Promise<void> {
    await this.database.getClient().ralphGuildConfig.update({
      where: { guildId },
      data: { setupComplete: true },
    });
  }

  /** Descarta un asistente incompleto: la fila solo se borra si no estaba activa. */
  async cancelarIncompleta(guildId: string): Promise<boolean> {
    const resultado = await this.database.getClient().ralphGuildConfig.deleteMany({
      where: { guildId, setupComplete: false },
    });
    return resultado.count === 1;
  }

  /** Elimina la configuración completa del servidor (auditable y destructivo a propósito). */
  async eliminar(guildId: string): Promise<boolean> {
    const resultado = await this.database.getClient().ralphGuildConfig.deleteMany({ where: { guildId } });
    return resultado.count === 1;
  }
}
