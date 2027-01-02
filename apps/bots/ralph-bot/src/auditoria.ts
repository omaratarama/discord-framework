import { EmbedBuilder, type Client, type ColorResolvable } from 'discord.js';
import { errorMessage } from '@framework/shared';
import type { Logger } from '@framework/logger';
import type { TipoCaso } from './tipos';

const COLORES: Readonly<Record<TipoCaso, ColorResolvable>> = {
  ban: 0xed4245,
  unban: 0x57f287,
  kick: 0xee9630,
  timeout: 0xfaa61a,
  untimeout: 0x57f287,
  warn: 0xfee75c,
  clearwarnings: 0x5865f2,
  purge: 0x9b59b6,
  slowmode: 0x3498db,
  lock: 0x992d22,
  unlock: 0x2ecc71,
  config: 0x5865f2,
  emergencia: 0xe67e22,
};

export interface InfoAuditoria {
  readonly guildId: string;
  readonly caso: number | null;
  readonly tipo: TipoCaso;
  readonly moderadorId: string;
  readonly objetivoId?: string;
  readonly razon?: string;
  readonly duracion?: string;
  readonly resultado: 'success' | 'failed';
  readonly detalle?: string;
}

/**
 * Envía el registro de auditoría al canal configurado del servidor.
 * Best-effort: un canal inaccesible se registra pero jamás rompe la acción
 * de moderación ya ejecutada.
 */
export async function enviarRegistro(cliente: Client, logger: Logger, canalId: string, info: InfoAuditoria): Promise<boolean> {
  const descripciones: Record<string, string> = {
    ban: 'Baneo', unban: 'Desbaneo', kick: 'Expulsión', timeout: 'Timeout',
    untimeout: 'Retirada de timeout', warn: 'Advertencia', clearwarnings: 'Limpieza de advertencias',
    purge: 'Purga de mensajes', slowmode: 'Modo lento', lock: 'Canal bloqueado',
    unlock: 'Canal desbloqueado', config: 'Configuración', emergencia: 'Modo de emergencia',
  };
  const embed = new EmbedBuilder()
    .setTitle(`Caso #${info.caso ?? '—'} · ${descripciones[info.tipo] ?? info.tipo}`)
    .setColor(COLORES[info.tipo] ?? 0x5865f2)
    .setTimestamp()
    .addFields(
      { name: 'Moderador', value: `<@${info.moderadorId}>`, inline: true },
      ...(info.objetivoId !== undefined ? [{ name: 'Usuario', value: `<@${info.objetivoId}>`, inline: true }] : []),
      { name: 'Resultado', value: info.resultado === 'success' ? '✅ Aplicada' : '❌ Fallida', inline: true },
      ...(info.duracion !== undefined ? [{ name: 'Duración', value: info.duracion, inline: true }] : []),
      { name: 'Motivo', value: info.razon?.slice(0, 900) || '(sin motivo)' },
      ...(info.detalle !== undefined ? [{ name: 'Detalle', value: info.detalle.slice(0, 900) }] : []),
    );
  try {
    const canal = await cliente.channels.fetch(canalId);
    if (canal === null || !canal.isTextBased()) {
      logger.warn(`El canal de registros '${canalId}' no es accesible o no es de texto.`);
      return false;
    }
    // Estrechamiento tipográfico: el envío existe en todo canal de texto.
    const destino = canal as unknown as { send(opciones: { embeds: [EmbedBuilder] }): Promise<unknown> };
    await destino.send({ embeds: [embed] });
    return true;
  } catch (error) {
    logger.warn(`No se pudo enviar el registro de auditoría a '${canalId}': ${errorMessage(error)}`);
    return false;
  }
}

/** Estado legible de un caso para los listados de historial. */
export function estadoLegible(estado: string): string {
  const mapa: Record<string, string> = {
    active: 'activa', cleared: 'limpiada', reverted: 'revertida', applied: 'aplicada',
  };
  return mapa[estado] ?? estado;
}
