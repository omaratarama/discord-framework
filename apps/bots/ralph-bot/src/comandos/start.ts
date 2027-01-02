import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { defineCommand, type CommandContext, type Responder } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { dependencias } from '../dependencias';
import { estadoEmergencia } from '../proteccion/emergencia';
import { nivelSuficiente } from '../ayuda';
import { arrancarAsistente } from './setup';
import type { NivelRalph } from '../tipos';

/**
 * Punto de entrada sencillo de Ralph. Comparte la lógica de arranque del
 * asistente con /setup (arrancarAsistente) sin duplicarla: según el estado
 * del servidor y el nivel del invocante muestra el asistente, un resumen o
 * una explicación pública de Ralph.
 */
export const startCommand = defineCommand({
  name: 'start',
  data: new SlashCommandBuilder()
    .setName('start')
    .setDescription('Empieza con Ralph: configuración inicial o resumen del estado'),
  // Sin permisos declarados: el acceso se decide por nivel (el propietario y
  // los Administradores de Discord tienen acceso administrativo; el resto
  // recibe la explicación pública). La lógica administrativa interna nunca
  // se expone a quien no está autorizado.
  async execute({ interaction, respond }: CommandContext) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('Ralph funciona dentro de servidores: invócame desde uno para empezar.');
      return;
    }
    const deps = dependencias();
    const config = await deps.reposConfig.leer(guildId);
    const nivel: NivelRalph | 'ninguno' = deps.proveedor.nivelDeGrants(
      await deps.proveedor.grantsDe(guildId, interaction.user.id, {
        ...(interaction.guild?.ownerId !== undefined ? { guildOwnerId: interaction.guild.ownerId } : {}),
        ...(typeof (interaction as { memberPermissions?: { toArray?: () => string[] } }).memberPermissions?.toArray === 'function'
          ? { discordPermissions: (interaction as { memberPermissions: { toArray(): string[] } }).memberPermissions.toArray() }
          : {}),
      }),
    );

    // Servidor sin configurar: solo el propietario o un Administrador de
    // Discord (nivel 'admin' nativo) pueden iniciar el asistente.
    if (config === null || !config.setupComplete) {
      if (nivel === 'admin') {
        await arrancarAsistente(guildId, respond);
        return;
      }
      await respond.ephemeralReply(
        'Este servidor todavía no tiene Ralph configurado. Pide al **propietario del servidor** (o a un administrador de Discord) que ejecute `/start` para configurarlo.',
      );
      return;
    }

    // Configurado: los niveles de Ralph ven el resumen del estado.
    if (nivelSuficiente(nivel, 'ayudante')) {
      await responderResumen(guildId, respond, config.setupComplete);
      return;
    }
    await respond.ephemeralReply(explencionPublica());
  },
});

// arrancarAsistente viene de ./setup: el MISMO flujo de /setup, sin duplicar.

/** Resumen del estado de Ralph para niveles autorizados. */
async function responderResumen(guildId: string, respond: Responder, _completa: boolean): Promise<void> {
  const deps = dependencias();
  const config = await deps.reposConfig.leer(guildId);
  if (config === null) {
    await respond.ephemeralReply('Este servidor no tiene Ralph configurado todavía: ejecuta /start antes.');
    return;
  }
  const recuentoAlertas = await deps.reposAlertas.contarPorEstado(guildId);
  const emergencia = await estadoEmergencia(guildId);
  const activos = config.protection;
  const embed = new EmbedBuilder()
    .setTitle('Ralph — estado del servidor')
    .setColor(config.setupComplete ? 0x57f287 : 0xfee75c)
    .setDescription('Configuración activa. Opciones principales abajo.')
    .addFields(
      { name: 'Configuración', value: config.setupComplete ? 'completa y activa' : 'incompleta (continúa con /start)' },
      { name: 'Roles', value: `${config.adminRoles.length} admin · ${config.moderatorRoles.length} moderador · ${config.helperRoles.length} ayudante` },
      { name: 'Protección', value: `spam: ${activos.antispam.enabled ? '🟢' : '🔴'} · menciones: ${activos.menciones.enabled ? '🟢' : '🔴'} · filtros: ${activos.filtros.enabled ? '🟢' : '🔴'} · raid: ${activos.antiraid.enabled ? '🟢' : '🔴'}` },
      { name: 'Emergencia', value: emergencia?.activa ? '🚨 ACTIVA' : 'inactiva', inline: true },
      { name: 'Alertas', value: `pendientes: ${recuentoAlertas['pendiente'] ?? 0} · en revisión: ${recuentoAlertas['en_revision'] ?? 0}`, inline: true },
      { name: 'Opciones', value: '• `/config proteccion` — ajustar sistemas\n• `/alertas` — cola de moderación\n• `/help` — comandos disponibles para tu nivel\n• `/setup` — reconfigurar desde cero' },
    );
  await respond.ephemeralReply({ embeds: [embed] });
}

/** Explicación pública (sin datos del servidor) para miembros sin nivel. */
function explencionPublica(): string {
  return [
    '**Ralph** es el bot de moderación y seguridad de este servidor: advertencias, sanciones y protección automática contra spam y raids.',
    '',
    'Si necesitas ayuda de moderación, avisa a un moderador del servidor. Si quieres Ralph en otro servidor, su propietario puede configurarlo con `/start`.',
  ].join('\n');
}

export const ayudaStart: EntradaAyuda = {
  categoria: 'Configuración',
  sintaxis: '/start',
  resumen: 'Punto de entrada: configuración inicial (propietario/admin) o resumen de estado.',
  nivelMinimo: 'todos',
  ejemplos: ['/start'],
  restricciones: ['El asistente de configuración solo lo abre un Administrador de Ralph (o el propietario).'],
  errores: [],
};
