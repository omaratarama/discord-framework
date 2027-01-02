import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { canalExcluido } from '../autoridad';
import { bloquearCanal } from '../moderacion/acciones';
import { canalTexto, ejecutarYCRegistrar, prepararBase } from './util';

/** Bloquea el envío de mensajes del canal para @everyone. */
export const lockCommand = defineCommand({
  name: 'lock',
  data: new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Bloquea el envío de mensajes en un canal')
    .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto, el actual)'))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo del bloqueo').setMaxLength(500)),
  permissions: ['ralph.lock'],
  denialMessage: 'No tienes un rol de Ralph autorizado para bloquear canales.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    const canal = canalTexto(interaction.options.getChannel('canal') ?? interaction.channel);
    if (canal === null) {
      await respond.ephemeralReply('El bloqueo requiere un canal de texto del servidor.');
      return;
    }
    if (canalExcluido(base.config, canal.id)) {
      await respond.ephemeralReply('Ese canal está excluido de las acciones de moderación.');
      return;
    }
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'lock', razon: motivo, estadoExito: 'applied', metadata: { canal: canal.id } },
      () => bloquearCanal(canal, motivo),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `🔒 Canal <#${canal.id}> bloqueado para @everyone. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó el bloqueo (caso #${resultado.casoNumber}, fallido): ${resultado.detalleError}`,
    );
  },
});

export const ayudaLock: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/lock [canal] [motivo]',
  resumen: 'Bloquea el envío de mensajes del canal para @everyone.',
  nivelMinimo: 'moderador',
  ejemplos: ['/lock #general raid'],
  restricciones: ['Ralph necesita rol por encima del canal y permiso ManageChannels.'],
  errores: ['El bloqueo falla si Ralph no puede editar los permisos del canal.'],
};
