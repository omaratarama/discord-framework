import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { textoMotivoRechazo } from '../autoridad';
import { banear } from '../moderacion/acciones';
import { aJerarquia, buscarMiembro, ejecutarYCRegistrar, jerarquiaAusente, prepararBase, verificarSancion } from './util';

const MAXIMO_MOTIVO = 500;

/** Banea a un usuario del servidor y registra el caso con el resultado real. */
export const banCommand = defineCommand({
  name: 'ban',
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Expulsa permanentemente a un usuario del servidor')
    .addUserOption((o) => o.setName('usuario').setDescription('Usuario a banear').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo del baneo').setMaxLength(MAXIMO_MOTIVO))
    .addIntegerOption((o) =>
      o.setName('borrar-mensajes').setDescription('Días de mensajes previos a borrar (0–7)').setMinValue(0).setMaxValue(7),
    ),
  permissions: ['ralph.ban'],
  denialMessage: 'No tienes un rol de Ralph autorizado para banear.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const usuario = interaction.options.getUser('usuario', true);
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, MAXIMO_MOTIVO);
    const borrarDias = interaction.options.getInteger('borrar-mensajes') ?? 0;
    const miembro = await buscarMiembro(base.guild, usuario.id);
    const objetivo = miembro !== null ? aJerarquia(miembro) : jerarquiaAusente(usuario.id);
    const rechazo = verificarSancion(base, objetivo);
    if (rechazo !== null) {
      await respond.ephemeralReply(textoMotivoRechazo(rechazo));
      return;
    }
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'ban', targetId: usuario.id, razon: motivo, estadoExito: 'applied', metadata: { borrarDias } },
      () => banear(base.guild, usuario.id, motivo, borrarDias),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `✅ **${usuario.tag}** baneado. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó el baneo (caso #${resultado.casoNumber}, registrado como fallido): ${resultado.detalleError}`,
    );
  },
});

export const ayudaBan: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/ban usuario motivo [borrar-mensajes]',
  resumen: 'Expulsa permanentemente a un usuario del servidor.',
  nivelMinimo: 'moderador',
  ejemplos: ['/ban @usuario spam repetido', '/ban @usuario raids 2'],
  restricciones: [
    'No se aplica al propietario del servidor, a bots ni a excluidos de moderación.',
    'El rol del objetivo debe ser inferior al tuyo y al de Ralph.',
  ],
  errores: [
    'Discord rechazó el baneo: Ralph no tiene permiso BanMembers o su rol es inferior.',
    'Sin rol de Moderador/Administrador de Ralph el comando se deniega.',
  ],
};
