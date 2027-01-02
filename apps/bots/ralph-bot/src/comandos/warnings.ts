import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { estadoLegible } from '../auditoria';
import { dependencias } from '../dependencias';
import { prepararBase } from './util';

/** Lista las advertencias de un usuario (activas e historial de casos). */
export const warningsCommand = defineCommand({
  name: 'warnings',
  data: new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('Consulta las advertencias de un usuario')
    .addUserOption((o) => o.setName('usuario').setDescription('Usuario a consultar').setRequired(true)),
  permissions: ['ralph.warnings'],
  denialMessage: 'No tienes un rol de Ralph autorizado para consultar advertencias.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const usuario = interaction.options.getUser('usuario', true);
    const casos = await dependencias().reposCasos.historialDeUsuario(base.guildId, usuario.id);
    const activas = casos.filter((c) => c.type === 'warn' && c.status === 'active');
    const historial = casos.filter((c) => c.type === 'warn' && c.status !== 'active').slice(0, 10);
    const embed = new EmbedBuilder()
      .setTitle(`Advertencias de ${usuario.tag} en este servidor`)
      .setColor(0xfee75c)
      .addFields({ name: 'Activas', value: String(activas.length), inline: true })
      .addFields({ name: 'Total de casos', value: String(casos.length), inline: true });
    if (activas.length > 0) {
      embed.setDescription(
        activas
          .slice(0, 10)
          .map((c) => `**#${c.caseNumber}** · <t:${Math.floor(c.createdAt.getTime() / 1000)}:R> · ${c.reason ?? 'sin motivo'}`)
          .join('\n'),
      );
    } else {
      embed.setDescription('Sin advertencias activas.');
    }
    if (historial.length > 0) {
      embed.addFields({
        name: 'Historial reciente (limpiadas)',
        value: historial.map((c) => `**#${c.caseNumber}** · ${estadoLegible(c.status)}`).join('\n').slice(0, 1000),
      });
    }
    await respond.ephemeralReply({ embeds: [embed] });
  },
});

export const ayudaWarnings: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/warnings usuario',
  resumen: 'Consulta las advertencias activas y el historial de un usuario.',
  nivelMinimo: 'ayudante',
  ejemplos: ['/warnings @usuario'],
  restricciones: ['Respuesta efímera: los datos de moderación no se exponen al canal.'],
  errores: [],
};
