import type { GuildMember } from 'discord.js';
import { SlashCommandBuilder } from 'discord.js';
import { defineCommand, errorMessage } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import type { Escalon } from '../tipos';
import { textoMotivoRechazo } from '../autoridad';
import { dependencias } from '../dependencias';
import { duracionLegible } from '../duracion';
import { aplicarEscalon, escalonPara, textoEscalon } from '../moderacion/escalada';
import { enviarRegistro } from '../auditoria';
import { aJerarquia, buscarMiembro, ejecutarYCRegistrar, jerarquiaAusente, prepararBase, verificarSancion, type BaseModeracion } from './util';

/**
 * Advierte a un usuario: registra el caso, aplica la sanción progresiva
 * configurada del servidor (si procede) y audita ambas acciones. La escalada
 * se decide sobre el recuento tras el alta y nunca se registra como aplicada
 * si Discord la rechaza.
 */
export const warnCommand = defineCommand({
  name: 'warn',
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Registra una advertencia para un usuario')
    .addUserOption((o) => o.setName('usuario').setDescription('Usuario advertido').setRequired(true))
    .addStringOption((o) => o.setName('motivo').setDescription('Motivo de la advertencia').setRequired(true).setMaxLength(500)),
  permissions: ['ralph.warn'],
  denialMessage: 'No tienes un rol de Ralph autorizado para advertir.',
  async execute({ interaction, respond }) {
    const base = await prepararBase(interaction);
    if ('error' in base) {
      await respond.ephemeralReply(base.error);
      return;
    }
    const usuario = interaction.options.getUser('usuario', true);
    const motivo = interaction.options.getString('motivo', true).slice(0, 500);
    const miembro = await buscarMiembro(base.guild, usuario.id);
    const objetivo = miembro !== null ? aJerarquia(miembro) : jerarquiaAusente(usuario.id);
    const rechazo = verificarSancion(base, objetivo);
    if (rechazo !== null) {
      await respond.ephemeralReply(textoMotivoRechazo(rechazo));
      return;
    }
    const resultado = await ejecutarYCRegistrar(
      base,
      { tipo: 'warn', targetId: usuario.id, razon: motivo, estadoExito: 'active' },
      async () => undefined, // La advertencia es un registro propio: no hay acción en Discord.
    );
    const activas = await dependencias().reposCasos.advertenciasActivas(base.guildId, usuario.id);
    const escalon = escalonPara(base.config?.escalones ?? [], activas.length);
    if (miembro === null || escalon === null || escalon.action === 'none') {
      await respond.ephemeralReply(
        `⚠️ Advertencia registrada para **${usuario.tag}** (caso #${resultado.casoNumber}; ${activas.length} activa(s)).${
          escalon === null ? ' Sin sanción progresiva para este número.' : ` Aplica: ${textoEscalon(escalon)}.`
        }`,
      );
      return;
    }
    // Sanción progresiva: comprueba de nuevo jerarquía y excepciones; si no
    // procede, no se ejecuta nada más allá de la advertencia registrada.
    const rechazoEscalada = verificarSancion(base, aJerarquia(miembro));
    if (rechazoEscalada !== null) {
      await respond.ephemeralReply(
        `⚠️ Advertencia registrada (caso #${resultado.casoNumber}; ${activas.length} activa(s)). La sanción progresiva no se aplicó: ${textoMotivoRechazo(rechazoEscalada)}.`,
      );
      return;
    }
    const detalleEscalada = await aplicarSancionProgresiva(base, miembro, escalon, motivo, resultado.casoNumber);
    await respond.ephemeralReply(
      `⚠️ Advertencia registrada para **${usuario.tag}** (caso #${resultado.casoNumber}; ${activas.length} activa(s)). Sanción progresiva: ${detalleEscalada}.`,
    );
  },
});

/** Aplica el escalón y registra su propio caso (actor: Ralph, automática). */
async function aplicarSancionProgresiva(
  base: BaseModeracion,
  miembro: GuildMember,
  escalon: Escalon,
  motivo: string,
  advertenciaCaso: number,
): Promise<string> {
  const deps = dependencias();
  const botUserId = base.bot.id;
  let resultado: 'success' | 'failed' = 'success';
  let detalleError: string | undefined;
  try {
    await aplicarEscalon({ guild: base.guild, objetivo: miembro, escalon, razon: `Advertencias de Ralph: ${motivo}` });
  } catch (error) {
    resultado = 'failed';
    detalleError = errorMessage(error);
  }
  const caso = await deps.reposCasos.registrar({
    guildId: base.guildId,
    moderatorId: botUserId,
    targetId: miembro.id,
    type: escalon.action === 'kick' ? 'kick' : escalon.action === 'ban' ? 'ban' : 'timeout',
    reason: `Sanción progresiva por ${motivo}`.slice(0, 500),
    ...(escalon.action === 'timeout' && escalon.durationMs !== undefined ? { durationMs: escalon.durationMs } : {}),
    outcome: resultado,
    status: resultado === 'success' ? 'applied' : 'failed',
    metadata: { automatica: true, advertenciaCaso, ...(detalleError !== undefined ? { error: detalleError } : {}) },
  });
  if (base.config?.logChannelId !== null && base.config?.logChannelId !== undefined) {
    await enviarRegistro(base.cliente, deps.logger, base.config.logChannelId, {
      guildId: base.guildId,
      caso: caso.caseNumber,
      tipo: escalon.action === 'kick' ? 'kick' : escalon.action === 'ban' ? 'ban' : 'timeout',
      moderadorId: botUserId,
      objetivoId: miembro.id,
      razon: `Sanción progresiva (advertencia #${advertenciaCaso}): ${motivo}`,
      ...(escalon.action === 'timeout' && escalon.durationMs !== undefined ? { duracion: duracionLegible(escalon.durationMs) } : {}),
      resultado,
      ...(resultado === 'failed' && detalleError !== undefined ? { detalle: detalleError } : {}),
    });
  }
  return resultado === 'success' ? textoEscalon(escalon) : `fallida al aplicarla (${detalleError})`;
}

export const ayudaWarn: EntradaAyuda = {
  categoria: 'Moderación',
  sintaxis: '/warn usuario motivo',
  resumen: 'Registra una advertencia y aplica la sanción progresiva configurada.',
  nivelMinimo: 'ayudante',
  ejemplos: ['/warn @usuario lenguaje agresivo'],
  restricciones: ['El propietario, los bots y los excluidos no pueden ser advertidos.', 'La sanción solo se aplica si la política del servidor la define.'],
  errores: ['La escalada no se duplica: el recuento y el alta son transaccionales (serializable).'],
};
