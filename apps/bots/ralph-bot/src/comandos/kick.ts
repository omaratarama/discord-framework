import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { textoMotivoRechazo } from '../autoridad';
import { expulsar } from '../moderacion/acciones';
import { aJerarquia, buscarMiembro, ejecutarYCRegistrar, prepararBase, verificarSancion } from './util';

/** Expulsa a un miembro presente del servidor. */
export const kickCommand = defineCommand({
  name: 'kick',
  data: new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Expulsa a un usuario del servidor')
    .addUserOption((o) => o.setName('usuario').setDescription('Usuario a expulsar').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo de la expulsión').setMaxLength(500)),
  permissions: ['ralph.kick'],
  denialMessage: 'No tienes un rol de Ralph autorizado para expulsar.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const usuario = interaction.options.getUser('usuario', true);
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    const miembro = await buscarMiembro(base.guild, usuario.id);
    if (miembro === null) {
      await respond.ephemeralReply(textoMotivoRechazo('objetivo-desconocido'));
      return;
    }
    const rechazo = verificarSancion(base, aJerarquia(miembro));
    if (rechazo !== null) {
      await respond.ephemeralReply(textoMotivoRechazo(rechazo));
      return;
    }
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'kick', targetId: usuario.id, razon: motivo, estadoExito: 'applied' },
      () => expulsar(miembro, motivo),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `✅ **${usuario.tag}** expulsado. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó la expulsión (caso #${resultado.casoNumber}, fallido): ${resultado.detalleError}`,
    );
  },
});

export const ayudaKick: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/kick usuario motivo',
  resumen: 'Expulsa a un usuario del servidor (puede volver a unirse).',
  nivelMinimo: 'moderador',
  ejemplos: ['/kick @usuario trolling'],
  restricciones: ['El usuario debe estar presente en el servidor y por debajo de tu rol y del de Ralph.'],
  errores: ['Ralph sin permiso KickMembers o con rol inferior al objetivo: caso fallido.'],
};
