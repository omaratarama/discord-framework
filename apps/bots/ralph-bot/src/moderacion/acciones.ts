import type { BanOptions, Guild, GuildMember } from 'discord.js';

/** Canal de texto del servidor sobre el que Ralph puede moderar. */
export interface CanalModerable {
  readonly id: string;
  readonly guildId: string;
  bulkDelete(cantidad: number, filtrarAntiguos: boolean): Promise<{ readonly size: number }>;
  setRateLimitPerUser(segundos: number, razon?: string): Promise<unknown>;
  readonly permissionOverwrites: {
    edit(id: string, opciones: Record<string, boolean | null>, motivo?: { reason: string }): Promise<unknown>;
  };
}

/** Ejecuta las acciones reales contra Discord: cada función lanza si la API
 *  rechaza la operación (el llamador registra el resultado real, nunca
 *  supone éxito). */

export async function banear(
  guild: Guild,
  userId: string,
  razon: string,
  borrarDias: number,
): Promise<void> {
  const opciones: BanOptions = { reason: razon, deleteMessageSeconds: Math.min(borrarDias, 7) * 86_400 };
  await guild.members.ban(userId, opciones);
}

export async function desbanear(guild: Guild, userId: string, razon: string): Promise<void> {
  await guild.bans.remove(userId, razon);
}

export async function expulsar(miembro: GuildMember, razon: string): Promise<void> {
  await miembro.kick(razon);
}

export async function aislar(miembro: GuildMember, ms: number, razon: string): Promise<void> {
  await miembro.timeout(ms, razon);
}

export async function liberar(miembro: GuildMember, razon: string): Promise<void> {
  await miembro.timeout(null, razon);
}

export async function purgar(canal: CanalModerable, cantidad: number, _razon: string): Promise<number> {
  // bulkDelete no admite motivo por mensaje: la razón queda en el caso y la auditoría.
  const borrados = await canal.bulkDelete(cantidad, true);
  return borrados.size;
}

export async function modoLento(canal: CanalModerable, segundos: number, razon: string): Promise<void> {
  await canal.setRateLimitPerUser(segundos, razon);
}

/** Bloquea el canal para @everyone denegando el envío de mensajes. */
export async function bloquearCanal(canal: CanalModerable, razon: string): Promise<void> {
  await canal.permissionOverwrites.edit(canal.guildId, { SendMessages: false }, { reason: razon });
}

/** Restaura el envío de mensajes anulando la denegación heredada. */
export async function desbloquearCanal(canal: CanalModerable, razon: string): Promise<void> {
  await canal.permissionOverwrites.edit(canal.guildId, { SendMessages: null }, { reason: razon });
}
