import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { defineCommand, type CommandContext } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { dependencias } from '../dependencias';
import { botonExcepciones, menuCanal, menuNivel, menuSanciones } from '../interacciones/config-ui';
import { embedProteccion, filaMenuProteccion } from '../interacciones/proteccion-ui';

/** Interfaz de gestión de la configuración desde Discord (admin de Ralph). */
export const configCommand = defineCommand({
  name: 'config',
  data: new SlashCommandBuilder()
    .setName('config')
    .setDescription('Gestión de la configuración de Ralph del servidor')
    .addSubcommand((s) => s.setName('roles').setDescription('Roles de Administrador, Moderador y Ayudante'))
    .addSubcommand((s) => s.setName('logs').setDescription('Canal de registros de moderación'))
    .addSubcommand((s) => s.setName('sanctions').setDescription('Política de sanciones progresivas'))
    .addSubcommand((s) => s.setName('exceptions').setDescription('Excepciones de moderación'))
    .addSubcommand((s) => s.setName('status').setDescription('Estado completo de la configuración'))
    .addSubcommand((s) => s.setName('proteccion').setDescription('Sistemas de protección automática')),
  permissions: ['ralph.config'],
  denialMessage: 'Solo un Administrador de Ralph puede gestionar la configuración.',
  subcommands: {
    roles: async (context) => { await subcomandoRoles(context); },
    logs: async (context) => { await subcomandoLogs(context); },
    sanctions: async (context) => { await subcomandoSanciones(context); },
    exceptions: async (context) => { await subcomandoExcepciones(context); },
    status: async (context) => { await subcomandoStatus(context); },
    proteccion: async (context) => { await subcomandoProteccion(context); },
  },
});

/** Requiere servidor y configuración activa: nada que configurar antes de /setup. */
async function baseConfigurada(context: CommandContext): Promise<{ guildId: string } | { error: string }> {
  const guildId = context.interaction.guildId;
  if (guildId === null) {
    return { error: 'La configuración solo puede hacerse dentro de un servidor.' };
  }
  const config = await dependencias().reposConfig.leer(guildId);
  if (config === null || !config.setupComplete) {
    return { error: 'Este servidor no tiene Ralph configurado todavía: ejecuta /setup primero.' };
  }
  return { guildId };
}

async function subcomandoRoles(context: CommandContext): Promise<void> {
  const base = await baseConfigurada(context);
  if ('error' in base) {
    await context.respond.ephemeralReply(base.error);
    return;
  }
  const config = await dependencias().reposConfig.leer(base.guildId);
  const embed = new EmbedBuilder()
    .setTitle('Roles de Ralph del servidor')
    .setColor(0x5865f2)
    .setDescription('Elige el nivel a modificar con el menú; los roles se eligen a continuación.')
    .addFields(
      { name: 'Administrador', value: config?.adminRoles.map((r) => `<@&${r}>`).join(' ') || '—' },
      { name: 'Moderador', value: config?.moderatorRoles.map((r) => `<@&${r}>`).join(' ') || '—' },
      { name: 'Ayudante', value: config?.helperRoles.map((r) => `<@&${r}>`).join(' ') || '—' },
    );
  await context.respond.ephemeralReply({ embeds: [embed], components: [menuNivel()] });
}

async function subcomandoLogs(context: CommandContext): Promise<void> {
  const base = await baseConfigurada(context);
  if ('error' in base) {
    await context.respond.ephemeralReply(base.error);
    return;
  }
  const config = await dependencias().reposConfig.leer(base.guildId);
  const embed = new EmbedBuilder()
    .setTitle('Canal de registros')
    .setColor(0x5865f2)
    .setDescription(
      config?.logChannelId !== null && config?.logChannelId !== undefined
        ? `Registro actual: <#${config.logChannelId}>. Usa el menú para cambiarlo.`
        : 'Sin canal configurado: las acciones se auditan solo en la base de datos. Elige uno con el menú.',
    );
  const [filaCanal, filaOmitir] = menuCanal();
  await context.respond.ephemeralReply({ embeds: [embed], components: [filaCanal, filaOmitir] });
}

async function subcomandoSanciones(context: CommandContext): Promise<void> {
  const base = await baseConfigurada(context);
  if ('error' in base) {
    await context.respond.ephemeralReply(base.error);
    return;
  }
  const config = await dependencias().reposConfig.leer(base.guildId);
  const escalera =
    config?.escalones.map((e) => `${e.at} → ${e.action}${e.action === 'timeout' ? ` (${Math.round((e.durationMs ?? 0) / 60_000)} min)` : ''}`).join(' · ') || 'sin política';
  const embed = new EmbedBuilder()
    .setTitle('Política de sanciones progresivas')
    .setColor(0x5865f2)
    .setDescription(`Actual: ${escalera}\n\nElige una política predefinida con el menú o ábrela personalizada.`)
    .addFields({ name: 'Formato del formulario', value: 'timeout 10m · kick · ban · nada (por número de advertencias)' });
  const [filaSanciones, filaForm] = menuSanciones();
  await context.respond.ephemeralReply({ embeds: [embed], components: [filaSanciones, filaForm] });
}

async function subcomandoExcepciones(context: CommandContext): Promise<void> {
  const base = await baseConfigurada(context);
  if ('error' in base) {
    await context.respond.ephemeralReply(base.error);
    return;
  }
  const config = await dependencias().reposConfig.leer(base.guildId);
  const embed = new EmbedBuilder()
    .setTitle('Excepciones de moderación')
    .setColor(0x5865f2)
    .setDescription('Usuarios, roles y canales que Ralph no sancionará. Edítalos con el botón.')
    .addFields(
      { name: `Usuarios (${config?.excludedUsers.length ?? 0})`, value: config?.excludedUsers.map((u) => `<@${u}>`).join(' ') || '—' },
      { name: `Roles (${config?.excludedRoles.length ?? 0})`, value: config?.excludedRoles.map((r) => `<@&${r}>`).join(' ') || '—' },
      { name: `Canales (${config?.excludedChannels.length ?? 0})`, value: config?.excludedChannels.map((c) => `<#${c}>`).join(' ') || '—' },
    );
  await context.respond.ephemeralReply({ embeds: [embed], components: [botonExcepciones()] });
}

async function subcomandoStatus(context: CommandContext): Promise<void> {
  const base = await baseConfigurada(context);
  if ('error' in base) {
    await context.respond.ephemeralReply(base.error);
    return;
  }
  const deps = dependencias();
  const config = await deps.reposConfig.leer(base.guildId);
  if (config === null) {
    return;
  }
  const activos = await deps.reposCasos.historial(base.guildId, 0, 1);
  const embed = new EmbedBuilder()
    .setTitle('Estado de Ralph en este servidor')
    .setColor(config.setupComplete ? 0x57f287 : 0xfee75c)
    .addFields(
      { name: 'Configuración', value: config.setupComplete ? 'completa y activa' : 'pendiente: ejecuta /setup' },
      { name: 'Roles', value: `${config.adminRoles.length} admin · ${config.moderatorRoles.length} mod · ${config.helperRoles.length} ayudante` },
      { name: 'Canal de registros', value: config.logChannelId !== null ? `<#${config.logChannelId}>` : 'sin canal' },
      { name: 'Último caso', value: activos[0] !== undefined ? `#${activos[0].caseNumber} (${activos[0].type})` : 'sin casos' },
    );
  await context.respond.ephemeralReply({ embeds: [embed] });
}

async function subcomandoProteccion(context: CommandContext): Promise<void> {
  const base = await baseConfigurada(context);
  if ('error' in base) {
    await context.respond.ephemeralReply(base.error);
    return;
  }
  const config = await dependencias().reposConfig.leer(base.guildId);
  if (config === null) {
    await context.respond.ephemeralReply('Este servidor no tiene Ralph configurado todavía: ejecuta /setup primero.');
    return;
  }
  await context.respond.ephemeralReply({ embeds: [embedProteccion(config)], components: [filaMenuProteccion()] });
}

export const ayudaConfig: EntradaAyuda = {
  categoria: 'Configuración',
  sintaxis: '/config roles|logs|sanctions|exceptions|status|proteccion',
  resumen: 'Consulta y modifica la configuración del servidor desde Discord.',
  nivelMinimo: 'admin',
  ejemplos: ['/config roles', '/config sanctions'],
  restricciones: ['Solo Administradores de Ralph.', 'Requiere /setup completado antes.'],
  errores: ['Servidor sin configurar: se indica explícitamente que está pendiente.'],
};
