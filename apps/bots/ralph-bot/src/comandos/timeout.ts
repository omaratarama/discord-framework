import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { textoMotivoRechazo } from '../autoridad';
import { MAXIMO_TIMEOUT_MS, parsearDuracion } from '../duracion';
import { aislar } from '../moderacion/acciones';
import { aJerarquia, buscarMiembro, ejecutarYCRegistrar, prepararBase, verificarSancion } from './util';

/** Aísla temporalmente a un miembro (timeout de Discord, máximo 28 días). */
export const timeoutCommand = defineCommand({
  name: 'timeout',
  data: new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Restringe temporalmente la participación de un usuario')
    .addUserOption((o) => o.setName('usuario').setDescription('Usuario a aislar').setRequired(true))
    .addStringOption((o) =>
      o.setName('duracion').setDescription('Duración: 30s, 10m, 2h, 7d (máx. 28d)').setRequired(true).setMaxLength(5),
    )
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo del timeout').setMaxLength(500)),
  permissions: ['ralph.timeout'],
  denialMessage: 'No tienes un rol de Ralph autorizado para aplicar timeouts.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const usuario = interaction.options.getUser('usuario', true);
    const textoDuracion = interaction.options.getString('duracion', true);
    const motivo = (interaction.options.getString('motivo') ?? 'Sin motivo').slice(0, 500);
    const ms = parsearDuracion(textoDuracion);
    if (ms === null || ms > MAXIMO_TIMEOUT_MS) {
      await respond.ephemeralReply('Duración inválida: usa 30s, 10m, 2h o 7d (máximo 28d).');
      return;
    }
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
      { tipo: 'timeout', targetId: usuario.id, razon: motivo, durationMs: ms, estadoExito: 'active' },
      () => aislar(miembro, ms, motivo),
    );
    await respond.ephemeralReply(
      resultado.resultado === 'success'
        ? `✅ **${usuario.tag}** aislado durante ${textoDuracion}. Caso #${resultado.casoNumber}.`
        : `❌ Discord rechazó el timeout (caso #${resultado.casoNumber}, fallido): ${resultado.detalleError}`,
    );
  },
});

export const ayudaTimeout: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/timeout usuario duracion motivo',
  resumen: 'Restringe temporalmente la participación (máximo 28 días).',
  nivelMinimo: 'moderador',
  ejemplos: ['/timeout @usuario 10m enfadado en el chat', '/timeout @usuario 2h spam'],
  restricciones: ['Duración con formato 30s/10m/2h/7d y máximo 28d; objetivo por debajo de tu rol.'],
  errores: ['Ralph sin permiso ModerateMembers: caso fallido registrado.', 'Duración inválida: se pide corrección antes de actuar.'],
};
