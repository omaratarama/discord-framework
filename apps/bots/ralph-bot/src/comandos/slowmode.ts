import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { canalExcluido } from '../autoridad';
import { modoLento } from '../moderacion/acciones';
import { canalTexto, ejecutarYCRegistrar, prepararBase } from './util';

/** Configura el modo lento del canal (0 lo desactiva). */
export const slowmodeCommand = defineCommand({
  name: 'slowmode',
  data: new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Configura el modo lento del canal')
    .addIntegerOption((o) => o.setName('segundos').setDescription('Segundos entre mensajes (0 desactiva, máx. 21600)').setRequired(true).setMinValue(0).setMaxValue(21600))
    .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto, el actual)'))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo').setMaxLength(500)),
  permissions: ['ralph.slowmode'],
  denialMessage: 'No tienes un rol de Ralph autorizado para el modo lento.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const segundos = interaction.options.getInteger('segundos', true);
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    const canal = canalTexto(interaction.options.getChannel('canal') ?? interaction.channel);
    if (canal === null) {
      await respond.ephemeralReply('El modo lento requiere un canal de texto del servidor.');
      return;
    }
    if (canalExcluido(base.config, canal.id)) {
      await respond.ephemeralReply('Ese canal está excluido de las acciones de moderación.');
      return;
    }
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'slowmode', razon: motivo, estadoExito: 'applied', metadata: { canal: canal.id, segundos } },
      () => modoLento(canal, segundos, motivo),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `✅ Modo lento del canal <#${canal.id}>: ${segundos === 0 ? 'desactivado' : `${segundos} s`}. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó el cambio (caso #${resultado.casoNumber}, fallido): ${resultado.detalleError}`,
    );
  },
});

export const ayudaSlowmode: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/slowmode segundos [canal] [motivo]',
  resumen: 'Configura el intervalo mínimo entre mensajes (0 lo desactiva).',
  nivelMinimo: 'moderador',
  ejemplos: ['/slowmode 10', '/slowmode 0 #general'],
  restricciones: ['Máximo 21600 s (6 horas).'],
  errores: ['Ralph sin permiso ManageChannels: caso fallido.'],
};
