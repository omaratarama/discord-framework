import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { canalExcluido } from '../autoridad';
import { purgar } from '../moderacion/acciones';
import { canalTexto, ejecutarYCRegistrar, prepararBase } from './util';

/** Purga mensajes recientes del canal (lote de hasta 100 por llamada API). */
export const purgeCommand = defineCommand({
  name: 'purge',
  data: new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Elimina mensajes recientes del canal (hasta 100)')
    .addIntegerOption((o) => o.setName('cantidad').setDescription('Mensajes a borrar (1–100)').setRequired(true).setMinValue(1).setMaxValue(100))
    .addChannelOption((o) => o.setName('canal').setDescription('Canal (por defecto, el actual)'))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo de la purga').setMaxLength(500)),
  permissions: ['ralph.purge'],
  denialMessage: 'No tienes un rol de Ralph autorizado para purgar mensajes.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const cantidad = interaction.options.getInteger('cantidad', true);
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    const canal = canalTexto(interaction.options.getChannel('canal') ?? interaction.channel);
    if (canal === null) {
      await respond.ephemeralReply('La purga requiere un canal de texto del servidor.');
      return;
    }
    if (canalExcluido(base.config, canal.id)) {
      await respond.ephemeralReply('Ese canal está excluido de las acciones de moderación.');
      return;
    }
    let borrados = 0;
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'purge', razon: motivo, estadoExito: 'applied', metadata: { canal: canal.id, solicitados: cantidad } },
      async () => {
        borrados = await purgar(canal as Parameters<typeof purgar>[0], cantidad, motivo);
      },
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `✅ ${borrados} mensaje(s) borrados del canal <#${canal.id}>. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó la purga (caso #${resultado.casoNumber}, fallida): ${resultado.detalleError}`,
    );
  },
});

export const ayudaPurge: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/purge cantidad [canal] [motivo]',
  resumen: 'Elimina hasta 100 mensajes recientes del canal (14 días máximo de Discord).',
  nivelMinimo: 'moderador',
  ejemplos: ['/purge 50', '/purge 30 #general flood de spam'],
  restricciones: ['Solo mensajes de los últimos 14 días (límite de la API).', 'Los canales excluidos no se purgan.'],
  errores: ['Ralph sin permiso ManageMessages en el canal: caso fallido.'],
};
