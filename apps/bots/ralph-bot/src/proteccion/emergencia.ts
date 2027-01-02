import { ChannelType, type Client, type Guild } from 'discord.js';
import { errorMessage } from '@framework/shared';
import { enviarRegistro } from '../auditoria';
import { dependencias } from '../dependencias';
import type { ConfigRalph } from '../tipos';
import { ejecutarYCargarCasoEmergencia } from './casos-emergencia';
import type { CapturaEmergencia, MedidasEmergencia } from '../persistencia/repositorio-emergencia';

/** Canal de texto bloqueable visto estructuralmente (Guild lo satisface). */
export interface CanalEmergencia {
  readonly id: string;
  readonly permissionOverwrites: {
    edit(id: string, opciones: Record<string, boolean | null>, razon?: { reason: string }): Promise<unknown>;
    readonly cache?: Map<string, { readonly sendMessages?: boolean | null }>;
  };
}

function esCanalEmergencia(canal: unknown): canal is CanalEmergencia {
  const posible = canal as { type?: number; id?: unknown; permissionOverwrites?: unknown } | null;
  return (
    posible !== null && posible !== undefined &&
    (posible.type === ChannelType.GuildText || posible.type === ChannelType.GuildAnnouncement) &&
    typeof posible.id === 'string' &&
    posible.permissionOverwrites !== undefined && posible.permissionOverwrites !== null
  );
}

export interface ResultadoEmergencia {
  readonly ok: boolean;
  readonly detalle: string;
  readonly canales: readonly string[];
}

/**
 * Modo de emergencia de Ralph: bloquea el envío de mensajes de @everyone en
 * los canales de texto (o los indicados), opcionalmente sube el nivel de
 * verificación del servidor y notifica a moderadores. CAPTURA el estado
 * anterior para restaurar SOLO los cambios hechos por Ralph.
 */
export async function activarEmergencia(entrada: {
  readonly guild: Guild;
  readonly config: ConfigRalph;
  readonly motivo: string;
  readonly activadoPor: 'manual' | 'automatica';
  readonly activadoPorId: string;
  readonly cliente: Client;
  readonly canalesPreferidos?: readonly string[];
}): Promise<ResultadoEmergencia> {
  const deps = dependencias();
  const guild = entrada.guild;
  const previa = await deps.reposEmergencia.leer(guild.id);
  if (previa !== null && previa.active) {
    return { ok: false, detalle: 'El modo de emergencia ya está activo en este servidor.', canales: [] };
  }

  // Canales objetivo: los indicados o todos los de texto del servidor.
  const todos = [...guild.channels.cache.values()];
  let candidatos: readonly CanalEmergencia[];
  if (entrada.canalesPreferidos !== undefined) {
    candidatos = entrada.canalesPreferidos
      .map((id) => guild.channels.cache.get(id))
      .filter((c) => c !== undefined && esCanalEmergencia(c));
  } else {
    candidatos = todos.filter((c) => esCanalEmergencia(c));
  }
  if (candidatos.length === 0) {
    return { ok: false, detalle: 'No hay canales de texto bloqueables en el servidor.', canales: [] };
  }

  const captura: Record<string, boolean | null> = {};
  const bloqueados: string[] = [];
  const fallos: string[] = [];
  for (const canal of candidatos) {
    try {
      const anterior = valorPrevioActual(canal, guild.id);
      await canal.permissionOverwrites.edit(guild.id, { SendMessages: false }, { reason: `Ralph: emergencia — ${entrada.motivo}` });
      captura[canal.id] = anterior;
      bloqueados.push(canal.id);
    } catch (error) {
      fallos.push(`${canal.id}: ${errorMessage(error)}`);
    }
  }

  // Nivel de verificación: medida opcional (captura el previo si se aplica).
  let verificacionPrevia: number | undefined;
  let verificacionSubida = false;
  const subir = entrada.config.protection.emergencia.subirVerificacion;
  if (subir) {
    try {
      verificacionPrevia = guild.verificationLevel;
      await guild.setVerificationLevel(2, `Ralph: emergencia — ${entrada.motivo}`);
      verificacionSubida = true;
    } catch (error) {
      fallos.push(`verificación: ${errorMessage(error)}`);
    }
  }

  const snapshot: CapturaEmergencia = { canales: captura, ...(verificacionPrevia !== undefined ? { verificacionPrevia } : {}) };
  const measures: MedidasEmergencia = {
    canalesBloqueados: bloqueados,
    verificacionSubida,
    controlIncorporaciones: entrada.config.protection.emergencia.expulsarNuevas,
    activacion: entrada.activadoPor,
  };
  await deps.reposEmergencia.activar(guild.id, {
    reason: entrada.motivo,
    activatedById: entrada.activadoPorId,
    snapshot,
    measures,
  });

  const caso = await ejecutarYCargarCasoEmergencia(entrada.config, {
    guildId: guild.id,
    activadoPorId: entrada.activadoPorId,
    motivo: entrada.motivo,
    activacion: entrada.activadoPor,
    canales: bloqueados,
    verificacionSubida,
    fallos,
  });

  if (entrada.config.logChannelId !== null) {
    await enviarRegistro(entrada.cliente, deps.logger, entrada.config.logChannelId, {
      guildId: guild.id,
      caso: caso.caseNumber,
      tipo: 'emergencia',
      moderadorId: entrada.activadoPorId,
      razon: entrada.motivo,
      resultado: 'success',
      detalle: `Canales bloqueados: ${bloqueados.length}${fallos.length > 0 ? `; fallos: ${fallos.length}` : ''}`.slice(0, 900),
    });
  }

  return {
    ok: bloqueados.length > 0 || verificacionSubida,
    detalle: bloqueados.length > 0
      ? `${bloqueados.length} canal(es) bloqueado(s)${verificacionSubida ? ' y verificación subida' : ''}${fallos.length > 0 ? ` (${fallos.length} fallo(s) registrados)` : ''}.`
      : `Sin cambios aplicados: ${fallos.slice(0, 2).join('; ')}`,
    canales: bloqueados,
  };
}

/**
 * Desactivación controlada: restaura SOLO los cambios que Ralph hizo. Si un
 * administrador modificó un canal después, su valor se respeta (no se
 * sobrescribe). Idempotente y sin restauraciones duplicadas.
 */
export async function desactivarEmergencia(entrada: {
  readonly guild: Guild;
  readonly config: ConfigRalph;
  readonly desactivadoPorId: string;
  readonly cliente: Client;
}): Promise<ResultadoEmergencia> {
  const deps = dependencias();
  const guild = entrada.guild;
  const estado = await deps.reposEmergencia.leer(guild.id);
  if (estado === null || !estado.active) {
    return { ok: false, detalle: 'El modo de emergencia no está activo en este servidor.', canales: [] };
  }
  const snapshot = (estado.snapshot ?? {}) as unknown as CapturaEmergencia;
  const measures = (estado.measures ?? {}) as unknown as MedidasEmergencia;
  const restaurados: string[] = [];
  const respetados: string[] = [];
  const fallos: string[] = [];

  for (const [canalId, valorPrevio] of Object.entries(snapshot.canales ?? {})) {
    try {
      const canal = await entrada.cliente.channels.fetch(canalId);
      if (canal === null || !esCanalEmergencia(canal)) {
        fallos.push(`${canalId}: canal no accesible o no moderable`);
        continue;
      }
      const actual = valorPrevioActual(canal, guild.id);
      // Solo se restaura lo que Ralph puso (SendMessages=false). Un cambio
      // posterior de un administrador (true u otro valor) se respeta.
      if (actual === false) {
        await canal.permissionOverwrites.edit(guild.id, { SendMessages: valorPrevio === undefined ? null : valorPrevio }, { reason: 'Ralph: fin de la emergencia' });
        restaurados.push(canalId);
      } else {
        respetados.push(canalId);
      }
    } catch (error) {
      fallos.push(`${canalId}: ${errorMessage(error)}`);
    }
  }

  let verificacionRestaurada = false;
  if (measures.verificacionSubida && snapshot.verificacionPrevia !== undefined) {
    try {
      await guild.setVerificationLevel(snapshot.verificacionPrevia, 'Ralph: fin de la emergencia');
      verificacionRestaurada = true;
    } catch (error) {
      fallos.push(`verificación: ${errorMessage(error)}`);
    }
  }

  await deps.reposEmergencia.desactivar(guild.id, entrada.desactivadoPorId);

  const caso = await ejecutarYCargarCasoEmergencia(entrada.config, {
    guildId: guild.id,
    activadoPorId: entrada.desactivadoPorId,
    motivo: 'Desactivación del modo de emergencia',
    activacion: measures.activacion,
    canales: restaurados,
    verificacionSubida: verificacionRestaurada,
    fallos,
    desactivacion: true,
    respetados,
  });

  if (entrada.config.logChannelId !== null) {
    await enviarRegistro(entrada.cliente, deps.logger, entrada.config.logChannelId, {
      guildId: guild.id,
      caso: caso.caseNumber,
      tipo: 'emergencia',
      moderadorId: entrada.desactivadoPorId,
      razon: 'Fin del modo de emergencia',
      resultado: 'success',
      detalle: `Restaurados: ${restaurados.length}; respetados (editados después): ${respetados.length}${fallos.length > 0 ? `; fallos: ${fallos.length}` : ''}`.slice(0, 900),
    });
  }

  return {
    ok: true,
    detalle: `Restaurado(s) ${restaurados.length}; respetado(s) ${respetados.length}${verificacionRestaurada ? '; verificación restaurada' : ''}${fallos.length > 0 ? ` (${fallos.length} fallo(s))` : ''}.`,
    canales: restaurados,
  };
}

/** Estado de emergencia legible para /emergencia estado. */
export async function estadoEmergencia(guildId: string): Promise<RalphEmergencyLegible | null> {
  const fila = await dependencias().reposEmergencia.leer(guildId);
  if (fila === null) {
    return null;
  }
  const measures = (fila.measures ?? {}) as unknown as MedidasEmergencia;
  const snapshot = (fila.snapshot ?? {}) as unknown as CapturaEmergencia;
  return {
    activa: fila.active,
    motivo: fila.reason,
    activadaPor: fila.activatedById,
    activadaEl: fila.activatedAt,
    desactivadaEl: fila.deactivatedAt,
    canales: measures.canalesBloqueados ?? [],
    verificacion: measures.verificacionSubida === true,
    controlIncorporaciones: measures.controlIncorporaciones === true,
    activacion: measures.activacion ?? 'manual',
    capturados: Object.keys(snapshot.canales ?? {}).length,
  };
}

export interface RalphEmergencyLegible {
  readonly activa: boolean;
  readonly motivo: string | null;
  readonly activadaPor: string | null;
  readonly activadaEl: Date | null;
  readonly desactivadaEl: Date | null;
  readonly canales: readonly string[];
  readonly verificacion: boolean;
  readonly controlIncorporaciones: boolean;
  readonly activacion: 'manual' | 'automatica';
  readonly capturados: number;
}

/** Valor vigente de SendMessages para @everyone (null = heredado). */
function valorPrevioActual(canal: { readonly permissionOverwrites?: unknown }, guildId: string): boolean | null {
  const overwrites = canal.permissionOverwrites as {
    cache?: Map<string, { sendMessages?: boolean | null }>;
  } | undefined;
  const paraEveryone = overwrites?.cache?.get(guildId);
  return paraEveryone?.sendMessages ?? null;
}
