import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { desbanear } from '../moderacion/acciones';
import { ejecutarYCRegistrar, prepararBase } from './util';

const PATRON_SNOWFLAKE = /^\d{17,20}$/;

/** Retira el baneo de un usuario por su identificador. */
export const unbanCommand = defineCommand({
  name: 'unban',
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Retira el baneo de un usuario por su id')
    .addStringOption((o) => o.setName('usuario-id').setDescription('Id del usuario baneado').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo del desbaneo').setMaxLength(500)),
  permissions: ['ralph.unban'],
  denialMessage: 'No tienes un rol de Ralph autorizado para retirar baneos.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const idCrudo = interaction.options.getString('usuario-id', true).replace(/[<>@!]/g, '').trim();
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    if (!PATRON_SNOWFLAKE.test(idCrudo)) {
      await respond.ephemeralReply('El identificador debe ser un id de Discord válido (17–20 dígitos).');
      return;
    }
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'unban', targetId: idCrudo, razon: motivo, estadoExito: 'reverted' },
      () => desbanear(base.guild, idCrudo, motivo),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `✅ Baneo retirado a <@${idCrudo}>. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó el desbaneo (caso #${resultado.casoNumber}): ese usuario no está baneado o la API falló (${resultado.detalleError}).`,
    );
  },
});

export const ayudaUnban: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/unban usuario-id motivo',
  resumen: 'Retira el baneo de un usuario por su id.',
  nivelMinimo: 'moderador',
  ejemplos: ['/unban 123456789012345678 segunda oportunidad'],
  restricciones: ['Requiere un id válido de Discord (17–20 dígitos).'],
  errores: ['El usuario no estaba baneado: Discord rechaza la operación y el caso queda como fallido.'],
};
