import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type ColorResolvable } from 'discord.js';
import type { RalphAlert } from '../generated/prisma';
import { severidadLegible } from './detectores';
import type { Severidad } from './tipos';

const COLORES: Readonly<Record<Severidad, ColorResolvable>> = {
  baja: 0x3498db,
  media: 0xfaa61a,
  alta: 0xed4245,
  critica: 0x992d22,
};

const DETECTORES: Readonly<Record<string, string>> = {
  antispam: 'Anti-Spam', menciones: 'Menciones', filtros: 'Filtros de contenido', antiraid: 'Anti-Raid',
};

/** Botones de acción sobre la alerta: customIds ESTÁTICOS (el enrutado los
 *  resuelve exactamente); la alerta concreta se identifica por el mensaje
 *  que contiene los botones (RalphAlert.messageId). */
export function filasAccionesAlerta(): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('alerta:advertir:v1').setLabel('Advertir').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('alerta:timeout:v1').setLabel('Timeout').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('alerta:expulsar:v1').setLabel('Expulsar').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('alerta:banear:v1').setLabel('Banear').setStyle(ButtonStyle.Danger),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('alerta:borrar:v1').setLabel('Borrar mensaje').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('alerta:ignorar:v1').setLabel('Ignorar').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('alerta:falso:v1').setLabel('Falso positivo').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('alerta:caso:v1').setLabel('Ver caso').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

/** Embed de la alerta con toda la información de la detección. */
export function embedAlerta(alerta: RalphAlert, accionLegible?: string): EmbedBuilder {
  const severidad = (COLORES[alerta.severity as Severidad] ?? 0xfaa61a) as ColorResolvable;
  const evidencia = alerta.evidence as Record<string, unknown> | null;
  const embed = new EmbedBuilder()
    .setTitle(`🛡️ Alerta #${alerta.alertNumber} · ${DETECTORES[alerta.detector] ?? alerta.detector}`)
    .setColor(severidad)
    .setTimestamp(alerta.createdAt)
    .addFields(
      { name: 'Gravedad', value: severidadLegible(alerta.severity as Severidad), inline: true },
      { name: 'Usuario', value: `<@${alerta.userId}>`, inline: true },
      { name: 'Canal', value: alerta.channelId !== null ? `<#${alerta.channelId}>` : '—', inline: true },
      { name: 'Regla detectada', value: alerta.rule.slice(0, 900) },
    );
  if (evidencia !== null && evidencia !== undefined) {
    const texto = Object.entries(evidencia)
      .map(([clave, valor]) => {
        const representacion = Array.isArray(valor) ? valor.join(', ') : String(valor);
        return `**${clave}**: ${representacion}`.slice(0, 180);
      })
      .filter((linea) => !linea.includes('undefined'))
      .join('\n');
    if (texto !== '') {
      embed.addFields({ name: 'Evidencia', value: texto.slice(0, 1000) });
    }
  }
  embed.addFields(
    { name: 'Acción automática', value: accionLegible ?? alerta.actionTaken ?? 'ninguna', inline: true },
    { name: 'Estado', value: estadoAlertaLegible(alerta.status) + (alerta.processedById !== null ? ` (por <@${alerta.processedById}>)` : ''), inline: true },
  );
  if (alerta.caseNumber !== null) {
    embed.addFields({ name: 'Caso vinculado', value: `#${alerta.caseNumber}`, inline: true });
  }
  return embed;
}

/** Estado legible de la alerta. */
export function estadoAlertaLegible(estado: string): string {
  const mapa: Record<string, string> = {
    pendiente: 'Pendiente',
    en_revision: 'En revisión',
    resuelta: 'Resuelta',
    descartada: 'Descartada',
    falso_positivo: 'Falso positivo',
  };
  return mapa[estado] ?? estado;
}
