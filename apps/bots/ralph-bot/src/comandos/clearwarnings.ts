import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { dependencias } from '../dependencias';
import { prepararBase } from './util';

/** Limpia las advertencias activas de un usuario y lo registra como caso. */
export const clearwarningsCommand = defineCommand({
  name: 'clearwarnings',
  data: new SlashCommandBuilder()
    .setName('clearwarnings')
    .setDescription('Limpia las advertencias activas de un usuario')
    .addUserOption((o) => o.setName('usuario').setDescription('Usuario cuyas advertencias se limpian').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo de la limpieza').setMaxLength(500)),
  permissions: ['ralph.clearwarnings'],
  denialMessage: 'No tienes un rol de Ralph autorizado para limpiar advertencias.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const usuario = interaction.options.getUser('usuario', true);
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    const { limpiadas, caso } = await dependencias().reposCasos.limpiarAdvertencias(
      base.guildId,
      usuario.id,
      base.moderador.id,
      motivo,
    );
    await respond.ephemeralReply(
      limpiadas > 0
        ? `✅ ${limpiadas} advertencia(s) de **${usuario.tag}** limpiadas. Caso #${caso.caseNumber}.`
        : `ℹ️ **${usuario.tag}** no tenía advertencias activas (caso #${caso.caseNumber}).`,
    );
  },
});

export const ayudaClearwarnings: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/clearwarnings usuario motivo',
  resumen: 'Limpia las advertencias activas de un usuario (queda registrado).',
  nivelMinimo: 'moderador',
  ejemplos: ['/clearwarnings @usuario el usuario apeló y fue aceptada'],
  restricciones: ['Solo Moderadores y Administradores de Ralph.'],
  errores: ['Sin advertencias activas: se registra el caso con cero limpiadas.'],
};
