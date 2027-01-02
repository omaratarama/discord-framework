import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { desbloquearCanal } from '../moderacion/acciones';
import { canalTexto, ejecutarYCRegistrar, prepararBase } from './util';

/** Restaura el envío de mensajes del canal (anula la denegación de @everyone). */
export const unlockCommand = defineCommand({
  name: 'unlock',
  data: new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Restaura el envío de mensajes en un canal')
    .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto, el actual)'))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo').setMaxLength(500)),
  permissions: ['ralph.unlock'],
  denialMessage: 'No tienes un rol de Ralph autorizado para desbloquear canales.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    const canal = canalTexto(interaction.options.getChannel('canal') ?? interaction.channel);
    if (canal === null) {
      await respond.ephemeralReply('El desbloqueo requiere un canal de texto del servidor.');
      return;
    }
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'unlock', razon: motivo, estadoExito: 'reverted', metadata: { canal: canal.id } },
      () => desbloquearCanal(canal, motivo),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `🔓 Canal <#${canal.id}> desbloqueado. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó el desbloqueo (caso #${resultado.casoNumber}, fallido): ${resultado.detalleError}`,
    );
  },
});

export const ayudaUnlock: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/unlock [canal] [motivo]',
  resumen: 'Restaura el envío de mensajes bloqueado por /lock.',
  nivelMinimo: 'moderador',
  ejemplos: ['/unlock #general'],
  restricciones: ['Anula la denegación heredada de @everyone: no restaura otras denegaciones previas.'],
  errores: [],
};
