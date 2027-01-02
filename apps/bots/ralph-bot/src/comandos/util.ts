import { ChannelType, type Client, type Guild, type GuildMember } from 'discord.js';
import type { CanalModerable } from '../moderacion/acciones';
import { errorMessage } from '@framework/shared';
import { canalExcluido, rechazoDeSancion, textoMotivoRechazo, type MiembroJerarquia, type MotivoRechazo } from '../autoridad';
import { enviarRegistro } from '../auditoria';
import { dependencias } from '../dependencias';
import { duracionLegible } from '../duracion';
import type { ConfigRalph, EstadoCaso, TipoCaso } from '../tipos';

/** Base de una acción de moderación: servidor, moderador real, bot y config. */
export interface BaseModeracion {
  readonly cliente: Client;
  readonly guild: Guild;
  readonly guildId: string;
  readonly moderador: MiembroJerarquia;
  readonly bot: MiembroJerarquia;
  readonly config: ConfigRalph | null;
}

/** Interacción mínima para preparar la base (comandos y botones la satisfacen). */
export interface InteraccionBase {
  readonly guild: Guild | null;
  readonly guildId: string | null;
  readonly user: { readonly id: string };
  readonly client: Client;
}

/** Prepara la base: exige servidor, moderador y bot resolvibles (fail-closed). */
export async function prepararBase(interaction: InteraccionBase): Promise<BaseModeracion | { readonly error: string }> {
  const guild = interaction.guild;
  const guildId = interaction.guildId;
  if (guild === null || guildId === null) {
    return { error: textoMotivoRechazo('sin-servidor') };
  }
  const deps = dependencias();
  const config = await deps.reposConfig.leer(guildId);
  let moderadorMiembro: GuildMember | null = null;
  let botMiembro: GuildMember | null = guild.members.me;
  try {
    moderadorMiembro = await guild.members.fetch(interaction.user.id);
    if (botMiembro === null) {
      botMiembro = await guild.members.fetchMe();
    }
  } catch (error) {
    deps.logger.warn(`No se pudo resolver al moderador o al bot en '${guildId}': ${errorMessage(error)}`);
  }
  if (moderadorMiembro === null) {
    return { error: 'No se pudo verificar tu posición en el servidor: operación rechazada.' };
  }
  if (botMiembro === null) {
    return { error: textoMotivoRechazo('jerarquia-bot') };
  }
  return {
    cliente: interaction.client,
    guild,
    guildId,
    moderador: aJerarquia(moderadorMiembro),
    bot: aJerarquia(botMiembro),
    config,
  };
}

/** Estrecha un canal de interacción a canal de texto moderable del servidor. */
export function canalTexto(canal: unknown): CanalModerable | null {
  const posible = canal as { id?: string; type?: ChannelType; guildId?: string | null } | null;
  if (posible === null || posible.id === undefined || posible.guildId === null || posible.guildId === undefined) {
    return null;
  }
  if (posible.type !== ChannelType.GuildText && posible.type !== ChannelType.GuildAnnouncement) {
    return null;
  }
  return canal as CanalModerable;
}

/** Vista de jerarquía de un miembro real de Discord. */
export function aJerarquia(miembro: GuildMember): MiembroJerarquia {
  return {
    id: miembro.id,
    user: { bot: miembro.user.bot },
    roleIds: [...miembro.roles.cache.keys()],
    posicion: miembro.roles.highest.position,
  };
}

/** Busca al objetivo (miembro presente); null si no está en el servidor. */
export async function buscarMiembro(guild: Guild, userId: string): Promise<GuildMember | null> {
  try {
    return await guild.members.fetch(userId);
  } catch {
    return null;
  }
}

/** Vista sintética de un usuario ausente (sin roles, sin posición). */
export function jerarquiaAusente(userId: string): MiembroJerarquia {
  return { id: userId, user: { bot: false }, roleIds: [], posicion: -1 };
}

/** Comprueba si el objetivo puede ser sancionado; devuelve el rechazo o null. */
export function verificarSancion(base: BaseModeracion, objetivo: MiembroJerarquia): MotivoRechazo | null {
  return rechazoDeSancion({
    servidor: base.guild,
    moderadorId: base.moderador.id,
    moderador: base.moderador,
    bot: base.bot,
    objetivo,
    config: base.config,
  });
}

/** ¿Canal fuera de las acciones de moderación (purga, bloqueo, modo lento)? */
export function canalProtegido(base: BaseModeracion, channelId: string): boolean {
  return canalExcluido(base.config, channelId);
}

export interface EntradaCaso {
  readonly tipo: TipoCaso;
  readonly targetId?: string;
  readonly razon?: string;
  readonly durationMs?: number;
  readonly metadata?: Record<string, unknown>;
  readonly estadoExito: EstadoCaso;
}

export interface ResultadoAccion {
  readonly resultado: 'success' | 'failed';
  readonly casoNumber: number;
  readonly detalleError?: string;
}

/**
 * Ejecuta la acción contra Discord, registra el caso con el resultado REAL y
 * envía la auditoría. Nunca registra éxito si Discord rechazó la acción.
 */
export async function ejecutarYCRegistrar(
  base: BaseModeracion,
  entrada: EntradaCaso,
  accion: () => Promise<void>,
): Promise<ResultadoAccion> {
  const deps = dependencias();
  let resultado: 'success' | 'failed' = 'success';
  let detalleError: string | undefined;
  try {
    await accion();
  } catch (error) {
    resultado = 'failed';
    detalleError = errorMessage(error);
  }
  const caso = await deps.reposCasos.registrar({
    guildId: base.guildId,
    moderatorId: base.moderador.id,
    ...(entrada.targetId !== undefined ? { targetId: entrada.targetId } : {}),
    type: entrada.tipo,
    ...(entrada.razon !== undefined ? { reason: entrada.razon } : {}),
    ...(entrada.durationMs !== undefined ? { durationMs: entrada.durationMs } : {}),
    outcome: resultado,
    status: resultado === 'success' ? entrada.estadoExito : 'failed',
    metadata: {
      ...(entrada.metadata ?? {}),
      ...(resultado === 'failed' && detalleError !== undefined ? { error: detalleError } : {}),
    },
  });
  if (base.config?.logChannelId !== null && base.config?.logChannelId !== undefined) {
    await enviarRegistro(base.cliente, deps.logger, base.config.logChannelId, {
      guildId: base.guildId,
      caso: caso.caseNumber,
      tipo: entrada.tipo,
      moderadorId: base.moderador.id,
      ...(entrada.targetId !== undefined ? { objetivoId: entrada.targetId } : {}),
      ...(entrada.razon !== undefined ? { razon: entrada.razon } : {}),
      ...(entrada.durationMs !== undefined ? { duracion: duracionLegible(entrada.durationMs) } : {}),
      resultado,
      ...(resultado === 'failed' && detalleError !== undefined ? { detalle: detalleError } : {}),
    });
  }
  return { resultado, casoNumber: caso.caseNumber, ...(detalleError !== undefined ? { detalleError } : {}) };
}
