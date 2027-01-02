import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { buildCustomId } from '@framework/core';

/** Menú de nivel para /config roles. */
export function menuNivel(): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(buildCustomId({ namespace: 'config', name: 'nivel', version: 'v1' }))
      .setPlaceholder('Nivel a modificar')
      .addOptions(
        { label: 'Administrador', value: 'admin', description: 'Acceso completo' },
        { label: 'Moderador', value: 'moderador', description: 'Acciones de moderación' },
        { label: 'Ayudante', value: 'ayudante', description: 'Advertencias y consultas' },
      ),
  );
}

/** Menú de roles del nivel dado (admin/moderador/ayudante). */
export function menuRoles(nivel: 'admin' | 'moderador' | 'ayudante'): ActionRowBuilder<RoleSelectMenuBuilder> {
  return new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId(buildCustomId({ namespace: 'config', name: 'roles', version: 'v1', args: [nivel] }))
      .setPlaceholder(`Roles del nivel ${nivel}`)
      .setMinValues(nivel === 'ayudante' ? 0 : 1)
      .setMaxValues(10),
  );
}

/** Menú de canal de registros. */
export function menuCanal(): [ActionRowBuilder<ChannelSelectMenuBuilder>, ActionRowBuilder<ButtonBuilder>] {
  return [
    new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId(buildCustomId({ namespace: 'config', name: 'canal', version: 'v1' }))
        .setChannelTypes(ChannelType.GuildText)
        .setPlaceholder('Canal de registros')
        .setMinValues(1)
        .setMaxValues(1),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buildCustomId({ namespace: 'config', name: 'canal-omitir', version: 'v1' }))
        .setLabel('Sin canal')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

/** Menú de política de sanciones + botón de formulario personalizado. */
export function menuSanciones(): [ActionRowBuilder<StringSelectMenuBuilder>, ActionRowBuilder<ButtonBuilder>] {
  return [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(buildCustomId({ namespace: 'config', name: 'sanciones', version: 'v1' }))
        .setPlaceholder('Política de sanciones')
        .addOptions(
          { label: 'Estándar', value: 'estandar', description: '1 aviso · 2 y 3 timeouts · 4 kick · 5 ban' },
          { label: 'Estricta', value: 'estricta', description: '1 timeout · 2 timeout 10m · 3 kick · 4 ban' },
          { label: 'Solo advertencias', value: 'ninguna', description: 'Sin sanciones automáticas' },
          { label: 'Personalizada…', value: 'personalizada', description: 'Formulario paso a paso' },
        ),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buildCustomId({ namespace: 'config', name: 'form', version: 'v1' }))
        .setLabel('Abrir formulario')
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

/** Botón para editar excepciones. */
export function botonExcepciones(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(buildCustomId({ namespace: 'config', name: 'excepciones', version: 'v1' }))
      .setLabel('Editar excepciones')
      .setStyle(ButtonStyle.Primary),
  );
}
