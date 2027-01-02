import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { defineCommand, type CommandContext } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { dependencias } from '../dependencias';
import { activarEmergencia, desactivarEmergencia, estadoEmergencia } from '../proteccion/emergencia';

/** Modo de emergencia de Ralph: activación/desactivación controladas. */
export const emergenciaCommand = defineCommand({
  name: 'emergencia',
  data: new SlashCommandBuilder()
    .setName('emergencia')
    .setDescription('Modo de emergencia de moderación del servidor')
    .addSubcommand((s) =>
      s.setName('activar').setDescription('Activa la emergencia (bloquea canales, opcionalmente verificación)')
        .addStringOption((o) => o.setName('motivo').setDescription('Motivo de la activación').setMaxLength(300)),
    )
    .addSubcommand((s) => s.setName('desactivar').setDescription('Desactiva la emergencia y restaura los cambios de Ralph'))
    .addSubcommand((s) => s.setName('estado').setDescription('Estado actual de la emergencia')),
  permissions: ['ralph.emergencia'],
  denialMessage: 'Solo un Administrador de Ralph puede gestionar el modo de emergencia.',
  subcommands: {
    activar: async (context: CommandContext) => {
      const { interaction } = context;
      if (interaction.guildId === null || interaction.guild === null) {
        await context.respond.ephemeralReply('El modo de emergencia solo puede usarse dentro de un servidor.');
        return;
      }
      const config = await dependencias().reposConfig.leer(interaction.guildId);
      if (config === null || !config.setupComplete) {
        await context.respond.ephemeralReply('Este servidor no tiene Ralph configurado: ejecuta /setup primero.');
        return;
      }
      const motivo = interaction.options.getString('motivo') ?? 'Emergencia manual';
      const resultado = await activarEmergencia({
        guild: interaction.guild,
        config,
        motivo,
        activadoPor: 'manual',
        activadoPorId: interaction.user.id,
        cliente: interaction.client,
      });
      await context.respond.ephemeralReply(
        resultado.ok ? `🚨 **Modo de emergencia activado.** ${resultado.detalle}` : `⚠️ ${resultado.detalle}`,
      );
    },
    desactivar: async (context: CommandContext) => {
      const { interaction } = context;
      if (interaction.guildId === null || interaction.guild === null) {
        await context.respond.ephemeralReply('El modo de emergencia solo puede usarse dentro de un servidor.');
        return;
      }
      const config = await dependencias().reposConfig.leer(interaction.guildId);
      if (config === null || !config.setupComplete) {
        await context.respond.ephemeralReply('Este servidor no tiene Ralph configurado: ejecuta /setup primero.');
        return;
      }
      const resultado = await desactivarEmergencia({
        guild: interaction.guild,
        config,
        desactivadoPorId: interaction.user.id,
        cliente: interaction.client,
      });
      await context.respond.ephemeralReply(
        resultado.ok ? `✅ **Emergencia desactivada.** ${resultado.detalle}` : `⚠️ ${resultado.detalle}`,
      );
    },
    estado: async (context: CommandContext) => {
      const { interaction } = context;
      if (interaction.guildId === null) {
        await context.respond.ephemeralReply('El estado solo puede consultarse dentro de un servidor.');
        return;
      }
      const estado = await estadoEmergencia(interaction.guildId);
      const embed = new EmbedBuilder().setTitle('Modo de emergencia').setColor(estado?.activa === true ? 0xe67e22 : 0x57f287);
      if (estado === null || !estado.activa) {
        embed.setDescription('Sin emergencia activa. La activación se hace con `/emergencia activar`.');
      } else {
        embed.addFields(
          { name: 'Motivo', value: (estado.motivo ?? '—').slice(0, 900) },
          {
            name: 'Activación',
            value: `${estado.activacion === 'automatica' ? 'automática (anti-raid)' : 'manual'}${estado.activadaPor !== null ? ` por <@${estado.activadaPor}>` : ''}`,
          },
          { name: 'Canales bloqueados', value: `${estado.canales.length} (capturados: ${estado.capturados})`, inline: true },
          { name: 'Verificación subida', value: estado.verificacion ? 'sí' : 'no', inline: true },
          { name: 'Control de incorporaciones', value: estado.controlIncorporaciones ? 'activo' : 'no', inline: true },
        );
      }
      await context.respond.ephemeralReply({ embeds: [embed] });
    },
  },
});

export const ayudaEmergencia: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/emergencia activar|desactivar|estado',
  resumen: 'Activa, desactiva y consulta el modo de emergencia del servidor.',
  nivelMinimo: 'admin',
  ejemplos: ['/emergencia activar raid en curso', '/emergencia desactivar'],
  restricciones: ['Solo Administradores de Ralph.', 'La restauración toca SOLO los cambios hechos por Ralph.'],
  errores: ['Si un administrador editó un canal durante la emergencia, su valor se respeta al restaurar.'],
};

