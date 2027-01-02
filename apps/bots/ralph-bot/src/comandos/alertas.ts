import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { defineCommand, type CommandContext } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { dependencias } from '../dependencias';
import { estadoAlertaLegible } from '../proteccion/alertas';
import { severidadLegible } from '../proteccion/detectores';
import type { Severidad } from '../proteccion/tipos';

const DETECTORES: Record<string, string> = {
  antispam: 'Anti-Spam', menciones: 'Menciones', filtros: 'Filtros', antiraid: 'Anti-Raid',
};

/** Consulta de alertas de protección pendientes o en revisión. */
export const alertasCommand = defineCommand({
  name: 'alertas',
  data: new SlashCommandBuilder()
    .setName('alertas')
    .setDescription('Alertas de protección pendientes o en revisión'),
  permissions: ['ralph.alertas'],
  denialMessage: 'No tienes un rol de Ralph autorizado para consultar alertas.',
  async execute({ interaction, respond }: CommandContext) {
    if (interaction.guildId === null) {
      await respond.ephemeralReply('Las alertas solo pueden consultarse dentro de un servidor.');
      return;
    }
    const deps = dependencias();
    const alertas = await deps.reposAlertas.pendientes(interaction.guildId, 0, 10);
    const recuentos = await deps.reposAlertas.contarPorEstado(interaction.guildId);
    const embed = new EmbedBuilder()
      .setTitle('Alertas de protección')
      .setColor(0xfaa61a)
      .setDescription(
        Object.entries(recuentos).map(([estado, total]) => `${estadoAlertaLegible(estado)}: **${total}**`).join(' · ') || 'sin alertas registradas',
      );
    if (alertas.length > 0) {
      embed.addFields({
        name: 'Pendientes y en revisión (más recientes)',
        value: alertas
          .map((a) => `**#${a.alertNumber}** · ${severidadLegible(a.severity as Severidad)} · ${DETECTORES[a.detector] ?? a.detector} · <@${a.userId}> · ${estadoAlertaLegible(a.status)}`)
          .join('\n')
          .slice(0, 1000),
      });
    } else {
      embed.addFields({ name: 'Pendientes', value: 'ninguna pendiente o en revisión' });
    }
    await respond.ephemeralReply({ embeds: [embed] });
  },
});

export const ayudaAlertas: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/alertas',
  resumen: 'Lista las alertas de protección pendientes o en revisión del servidor.',
  nivelMinimo: 'moderador',
  ejemplos: ['/alertas'],
  restricciones: ['Respuesta efímera: la cola de moderación no se expone al canal.'],
  errores: [],
};
