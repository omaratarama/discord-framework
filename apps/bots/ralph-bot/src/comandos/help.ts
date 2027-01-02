import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';
import { NIVEL_LEGIBLE, nivelSuficiente, type EntradaAyuda } from '../ayuda';
import { dependencias } from '../dependencias';
import type { NivelRalph } from '../tipos';

/** Ayuda generada desde los metadatos reales de los comandos de Ralph. */
export const helpCommand = defineCommand({
  name: 'help',
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Ayuda de Ralph: comandos, sintaxis y permisos')
    .addStringOption((o) => o.setName('comando').setDescription('Comando concreto a consultar').setMaxLength(32)),
  async execute({ interaction, respond }) {
    // Importación tardía: evita el ciclo estático con el registro de comandos.
    const { entradasAyuda } = await import('./registro');
    const deps = dependencias();
    const guildId = interaction.guildId;
    // Nivel con autoridad nativa incluida (propietario / Administrator).
    const nivel: NivelRalph | 'ninguno' =
      guildId !== null
        ? deps.proveedor.nivelDeGrants(await deps.proveedor.grantsDe(guildId, interaction.user.id, {
            ...(interaction.guild?.ownerId !== undefined ? { guildOwnerId: interaction.guild.ownerId } : {}),
          }))
        : 'ninguno';
    const consulta = interaction.options.getString('comando')?.trim().toLowerCase();
    if (consulta !== undefined && consulta !== '') {
      const entrada = entradasAyuda[consulta];
      if (entrada === undefined) {
        await respond.ephemeralReply(`Ralph no conoce el comando '${consulta}'. Usa /help para ver los disponibles.`);
        return;
      }
      if (!nivelSuficiente(nivel, entrada.nivelMinimo)) {
        await respond.ephemeralReply('Ese comando no está disponible para tu nivel de Ralph.');
        return;
      }
      await respond.ephemeralReply({ embeds: [embedDetalle(consulta, entrada)] });
      return;
    }
    const config = guildId !== null ? await deps.reposConfig.leer(guildId) : null;
    const embed = new EmbedBuilder()
      .setTitle('Ralph — moderación y seguridad')
      .setColor(config?.setupComplete ? 0x5865f2 : 0xfee75c)
      .setFooter({ text: `Tu nivel: ${NIVEL_LEGIBLE[nivel]}` });
    if (config === null || !config.setupComplete) {
      embed.setDescription(
        '⚠️ Este servidor no tiene Ralph configurado todavía: un Administrador del servidor debe ejecutar **/setup**.',
      );
      await respond.ephemeralReply({ embeds: [embed] });
      return;
    }
    for (const categoria of ['Moderación', 'Configuración', 'Información'] as const) {
      const visibles = Object.entries(entradasAyuda).filter(([, e]) => e.categoria === categoria && nivelSuficiente(nivel, e.nivelMinimo));
      if (visibles.length > 0) {
        embed.addFields({
          name: categoria,
          value: visibles.map(([nombre, e]) => `\`/${nombre}\` — ${e.resumen}`).join('\n').slice(0, 1000),
        });
      }
    }
    embed.addFields({
      name: 'Niveles de Ralph',
      value: 'Los roles del servidor asignan el nivel: Administrador, Moderador y Ayudante (configurados con /setup). Los permisos nativos de Discord no autorizan comandos de Ralph.',
    });
    await respond.ephemeralReply({ embeds: [embed] });
  },
});

function embedDetalle(nombre: string, entrada: EntradaAyuda): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(`/${nombre}`)
    .setDescription(entrada.resumen)
    .setColor(0x5865f2)
    .addFields(
      { name: 'Categoría', value: entrada.categoria, inline: true },
      { name: 'Autorizado para', value: NIVEL_LEGIBLE[entrada.nivelMinimo === 'todos' ? 'ninguno' : entrada.nivelMinimo], inline: true },
      { name: 'Sintaxis', value: entrada.sintaxis },
      { name: 'Ejemplos', value: entrada.ejemplos.join('\n') || '—' },
    );
  if (entrada.restricciones.length > 0) {
    embed.addFields({ name: 'Restricciones', value: entrada.restricciones.join('\n').slice(0, 1000) });
  }
  if (entrada.errores.length > 0) {
    embed.addFields({ name: 'Errores habituales', value: entrada.errores.join('\n').slice(0, 1000) });
  }
  return embed;
}

export const ayudaHelp: EntradaAyuda = {
  categoria: 'Información',
  sintaxis: '/help [comando]',
  resumen: 'Listado de comandos según tu nivel y ayuda detallada de cada uno.',
  nivelMinimo: 'todos',
  ejemplos: ['/help', '/help ban'],
  restricciones: ['Solo se muestran los comandos disponibles para tu nivel de Ralph.'],
  errores: [],
};
