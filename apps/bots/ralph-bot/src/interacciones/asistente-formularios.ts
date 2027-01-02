import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { buildCustomId, defineButtonHandler, defineModalHandler } from '@framework/core';
import { dependencias } from '../dependencias';
import { validarEscalones } from '../persistencia/repositorio-config';
import { pasoExcepciones, pasoProteccion } from './pasos';
import type { Escalon } from '../tipos';

const PERMISO = ['ralph.config'];
const MENSAJE_PERMISO = 'Solo un Administrador de Ralph puede usar el asistente.';
const PATRON_SNOWFLAKE = /^\d{17,20}$/;

/** Botón que abre el formulario de política personalizada. */
export const asistenteAbrirFormulario = defineButtonHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'form', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    if (interaction.guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    await respond.showModal(
      new ModalBuilder()
        .setCustomId(buildCustomId({ namespace: 'setup', name: 'personalizada', version: 'v1' }))
        .setTitle('Política de sanciones personalizada')
        .addComponents(
          fila('paso-2', 'Con 2 advertencias', 'timeout 10m · kick · ban · nada'),
          fila('paso-3', 'Con 3 advertencias', 'timeout 2h · kick · ban · nada'),
          fila('paso-4', 'Con 4 advertencias', 'kick · ban · nada'),
          fila('paso-5', 'Con 5 advertencias', 'ban · nada'),
        ),
    );
  },
});

function fila(id: string, titulo: string, ayuda: string): ActionRowBuilder<TextInputBuilder> {
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(titulo)
      .setPlaceholder(ayuda)
      .setStyle(TextInputStyle.Short)
      .setRequired(false),
  );
}

/** Analiza un paso del formulario: "timeout 10m" | kick | ban | nada | inválido. */
function parsearPaso(texto: string | null): Escalon['action'] | { timeout: number } | 'invalido' | null {
  if (texto === null) {
    return null;
  }
  const limpio = texto.trim().toLowerCase();
  if (limpio === '' || limpio === 'nada' || limpio === 'none') {
    return 'none';
  }
  if (limpio === 'kick' || limpio === 'ban') {
    return limpio;
  }
  const m = /^timeout\s+(\d+)\s*(s|m|h|d)$/.exec(limpio);
  if (m !== null) {
    const unidades: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
    const unidad = unidades[m[2] ?? ''] ?? 0;
    return { timeout: Number(m[1]) * unidad };
  }
  return 'invalido' as never;
}

/** Envío del formulario de política personalizada. */
export const asistentePersonalizada = defineModalHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'personalizada', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    const escalones: Escalon[] = [{ at: 1, action: 'none' }];
    try {
      for (const paso of [2, 3, 4, 5]) {
        const texto = interaction.fields.getTextInputValue(`paso-${paso}`);
        const parsed = parsearPaso(texto === '' ? null : texto);
        if (parsed === null) {
          continue;
        }
        if (parsed === 'invalido') {
          throw new Error(`El paso ${paso} no se entiende: usa "timeout 10m", "kick", "ban" o "nada".`);
        }
        if (typeof parsed === 'object') {
          if (parsed.timeout > 28 * 86_400_000) {
            throw new Error('El timeout no puede superar 28 días.');
          }
          escalones.push({ at: paso, action: 'timeout', durationMs: parsed.timeout });
        } else {
          escalones.push({ at: paso, action: parsed });
        }
      }
      validarEscalones(escalones, 'formulario');
    } catch (error) {
      await respond.ephemeralReply(error instanceof Error ? error.message : 'Política inválida.');
      return;
    }
    await dependencias().reposConfig.aplicar(guildId, { escalones });
    await respond.deferUpdate();
    const paso = pasoExcepciones();
    await respond.editReply({ embeds: paso.embeds, components: paso.components });
  },
});

/** Botón que abre el formulario de excepciones. */
export const asistenteAbrirExcepciones = defineButtonHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'excepciones', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    if (interaction.guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    await respond.showModal(
      new ModalBuilder()
        .setCustomId(buildCustomId({ namespace: 'setup', name: 'excepciones-modal', version: 'v1' }))
        .setTitle('Excepciones de moderación')
        .addComponents(
          filaExcepciones('usuarios', 'Ids de usuarios excluidos'),
          filaExcepciones('roles', 'Ids de roles excluidos'),
          filaExcepciones('canales', 'Ids de canales excluidos'),
        ),
    );
  },
});

function filaExcepciones(id: string, titulo: string): ActionRowBuilder<TextInputBuilder> {
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(titulo)
      .setPlaceholder('Ids separados por espacios o comas (pueden pegarse menciones)')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false),
  );
}

/** Envío del formulario de excepciones del asistente. */
export const asistenteExcepciones = defineModalHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'excepciones-modal', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    const usuarios = parsearIds(interaction.fields.getTextInputValue('usuarios'));
    const roles = parsearIds(interaction.fields.getTextInputValue('roles'));
    const canales = parsearIds(interaction.fields.getTextInputValue('canales'));
    if (usuarios === null || roles === null || canales === null) {
      await respond.ephemeralReply('Alguno de los valores no es un id válido de Discord (17–20 dígitos).');
      return;
    }
    await dependencias().reposConfig.aplicar(guildId, {
      excludedUsers: usuarios,
      excludedRoles: roles,
      excludedChannels: canales,
    });
    await respond.deferUpdate();
    const paso = pasoProteccion();
    await respond.editReply({ embeds: paso.embeds, components: paso.components });
  },
});

/** Divide una entrada de ids en ids válidos; null si hay algo inválido. */
function parsearIds(texto: string): string[] | null {
  const limpio = texto.replace(/[<>@!&#/]/g, ' ').trim();
  if (limpio === '') {
    return [];
  }
  const partes = limpio.split(/[\s,]+/).filter((p) => p !== '');
  if (partes.some((p) => !PATRON_SNOWFLAKE.test(p))) {
    return null;
  }
  return partes;
}
