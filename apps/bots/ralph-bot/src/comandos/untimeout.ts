import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { textoMotivoRechazo } from '../autoridad';
import { liberar } from '../moderacion/acciones';
import { buscarMiembro, ejecutarYCRegistrar, prepararBase } from './util';

/** Retira el timeout vigente de un miembro. */
export const untimeoutCommand = defineCommand({
  name: 'untimeout',
  data: new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription('Retira la restricción temporal de un usuario')
    .addUserOption((o) => o.setName('usuario').setDescription('Usuario a liberar').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo de la retirada').setMaxLength(500)),
  permissions: ['ralph.untimeout'],
  denialMessage: 'No tienes un rol de Ralph autorizado para retirar timeouts.',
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
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'untimeout', targetId: usuario.id, razon: motivo, estadoExito: 'reverted' },
      () => liberar(miembro, motivo),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `✅ **${usuario.tag}** liberado. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó la retirada (caso #${resultado.casoNumber}): ${resultado.detalleError}`,
    );
  },
});

export const ayudaUntimeout: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/untimeout usuario motivo',
  resumen: 'Retira la restricción temporal vigente de un usuario.',
  nivelMinimo: 'moderador',
  ejemplos: ['/untimeout @usuario cumplimiento del castigo'],
  restricciones: ['El usuario debe estar presente en el servidor.'],
  errores: ['Sin timeout vigente o Ralph sin permiso ModerateMembers: caso fallido.'],
};
