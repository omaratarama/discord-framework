import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, type Client } from 'discord.js';
import { buildCustomId, defineButtonHandler, defineModalHandler, defineSelectHandler } from '@framework/core';
import type { Logger } from '@framework/logger';
import { enviarRegistro } from '../auditoria';
import { dependencias } from '../dependencias';
import { POLITICAS, validarEscalones } from '../persistencia/repositorio-config';
import type { CamposConfigurables, ConfigRalph } from '../tipos';
import { menuRoles } from './config-ui';
import type { Escalon } from '../tipos';

const PERMISO = ['ralph.config'];
const MENSAJE_PERMISO = 'Solo un Administrador de Ralph puede modificar la configuración.';
const PATRON_SNOWFLAKE = /^\d{17,20}$/;

/** Registra el cambio de configuración como caso y lo audita. */
export async function registrarCambio(entrada: {
  readonly guildId: string;
  readonly moderadorId: string;
  readonly campo: string;
  readonly detalle: string;
  readonly cliente: Client;
  readonly logger: Logger;
  readonly config: ConfigRalph | null;
}): Promise<void> {
  const deps = dependencias();
  const caso = await deps.reposCasos.registrar({
    guildId: entrada.guildId,
    moderatorId: entrada.moderadorId,
    type: 'config',
    reason: `Cambio de configuración: ${entrada.campo}`,
    outcome: 'success',
    status: 'applied',
    metadata: { campo: entrada.campo, detalle: entrada.detalle },
  });
  if (entrada.config?.logChannelId != null) {
    await enviarRegistro(entrada.cliente, entrada.logger, entrada.config.logChannelId, {
      guildId: entrada.guildId,
      caso: caso.caseNumber,
      tipo: 'config',
      moderadorId: entrada.moderadorId,
      resultado: 'success',
      detalle: `${entrada.campo}: ${entrada.detalle}`.slice(0, 900),
    });
  }
  deps.proveedor.invalidar(entrada.guildId);
}

/** Menú de nivel → menú de roles del nivel. */
export const configNivel = defineSelectHandler({
  customId: buildCustomId({ namespace: 'config', name: 'nivel', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const nivel = interaction.values[0];
    if (nivel !== 'admin' && nivel !== 'moderador' && nivel !== 'ayudante') {
      await respond.ephemeralReply('Nivel desconocido.');
      return;
    }
    await respond.deferUpdate();
    await respond.editReply({
      content: `Elige los roles del nivel **${nivel}** de Ralph:`,
      embeds: [],
      components: [menuRoles(nivel)],
    });
  },
});

/** Menú de roles por nivel: guarda, audita e invalida la autorización. */
function handlerRoles(nivel: 'admin' | 'moderador' | 'ayudante') {
  return defineSelectHandler({
    customId: buildCustomId({ namespace: 'config', name: 'roles', version: 'v1', args: [nivel] }),
    permissions: PERMISO,
    denialMessage: MENSAJE_PERMISO,
    async handle({ interaction, respond }) {
      const guildId = interaction.guildId;
      if (guildId === null) {
        await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
        return;
      }
      if (nivel === 'admin' && interaction.values.length === 0) {
        await respond.ephemeralReply('Sin roles de Administrador nadie podría administrar Ralph: mantén al menos uno.');
        return;
      }
      const campo = nivel === 'admin' ? 'adminRoles' : nivel === 'moderador' ? 'moderatorRoles' : 'helperRoles';
      const deps = dependencias();
      const config = await deps.reposConfig.leer(guildId);
      await deps.reposConfig.aplicar(guildId, { [campo]: interaction.values } as CamposConfigurables);
      await registrarCambio({
        guildId,
        moderadorId: interaction.user.id,
        campo,
        detalle: `${interaction.values.length} rol(es)`,
        cliente: interaction.client,
        logger: deps.logger,
        config,
      });
      await respond.deferUpdate();
      await respond.editReply({
        content: `✅ Roles del nivel **${nivel}** actualizados (${interaction.values.length}).`,
        embeds: [],
        components: [],
      });
    },
  });
}

export const configRoles: ReturnType<typeof handlerRoles>[] = [
  handlerRoles('admin'),
  handlerRoles('moderador'),
  handlerRoles('ayudante'),
];

/** Canal de registros. */
export const configCanal = defineSelectHandler({
  customId: buildCustomId({ namespace: 'config', name: 'canal', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    const canal = interaction.values[0];
    if (guildId === null || canal === undefined) {
      await respond.ephemeralReply('Selecciona un canal de texto del servidor.');
      return;
    }
    await guardarCanal(guildId, canal, interaction.user.id, interaction.client, respond);
  },
});

/** Sin canal de registros. */
export const configCanalOmitir = defineButtonHandler({
  customId: buildCustomId({ namespace: 'config', name: 'canal-omitir', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    await guardarCanal(guildId, null, interaction.user.id, interaction.client, respond);
  },
});

async function guardarCanal(guildId: string, canal: string | null, moderadorId: string, cliente: Client, respond: { deferUpdate(): Promise<void>; editReply(o: { content: string; embeds: []; components: [] }): Promise<void>; ephemeralReply(m: string): Promise<void> }): Promise<void> {
  const deps = dependencias();
  const config = await deps.reposConfig.leer(guildId);
  await deps.reposConfig.aplicar(guildId, { logChannelId: canal });
  await registrarCambio({ guildId, moderadorId, campo: 'logChannelId', detalle: canal ?? 'sin canal', cliente, logger: deps.logger, config });
  await respond.deferUpdate();
  await respond.editReply({ content: canal !== null ? `✅ Canal de registros: <#${canal}>.` : '✅ Sin canal de registros (auditoría solo en base).', embeds: [], components: [] });
}

/** Política predefinida o apertura del formulario personalizado. */
export const configSanciones = defineSelectHandler({
  customId: buildCustomId({ namespace: 'config', name: 'sanciones', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    const valor = interaction.values[0];
    if (guildId === null || valor === undefined) {
      await respond.ephemeralReply('Selecciona una política.');
      return;
    }
    if (valor === 'personalizada') {
      await respond.deferUpdate();
      await respond.editReply({ content: 'Abre el formulario para definir cada paso:', embeds: [], components: [] });
      return;
    }
    const politica = POLITICAS[valor];
    if (politica === undefined) {
      await respond.ephemeralReply('Política desconocida.');
      return;
    }
    const deps = dependencias();
    const config = await deps.reposConfig.leer(guildId);
    await deps.reposConfig.aplicar(guildId, { escalones: politica });
    await registrarCambio({ guildId, moderadorId: interaction.user.id, campo: 'escalation', detalle: valor, cliente: interaction.client, logger: deps.logger, config });
    await respond.deferUpdate();
    await respond.editReply({ content: `✅ Política de sanciones: **${valor}**.`, embeds: [], components: [] });
  },
});

/** Botón del formulario de política personalizada. */
export const configForm = defineButtonHandler({
  customId: buildCustomId({ namespace: 'config', name: 'form', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    if (interaction.guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    await respond.showModal(
      new ModalBuilder()
        .setCustomId(buildCustomId({ namespace: 'config', name: 'personalizada', version: 'v1' }))
        .setTitle('Política personalizada')
        .addComponents(
          filaPaso('paso-2', 'Con 2 advertencias'),
          filaPaso('paso-3', 'Con 3 advertencias'),
          filaPaso('paso-4', 'Con 4 advertencias'),
          filaPaso('paso-5', 'Con 5 advertencias'),
        ),
    );
  },
});

function filaPaso(id: string, titulo: string): ActionRowBuilder<TextInputBuilder> {
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(titulo)
      .setPlaceholder('timeout 10m · kick · ban · nada')
      .setStyle(TextInputStyle.Short)
      .setRequired(false),
  );
}

/** Envío de la política personalizada desde /config. */
export const configPersonalizada = defineModalHandler({
  customId: buildCustomId({ namespace: 'config', name: 'personalizada', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    const escalones = parsearPolitica(interaction.fields);
    if (escalones === null) {
      await respond.ephemeralReply('Algún paso no se entiende: usa "timeout 10m", "kick", "ban" o "nada" (timeout máx. 28d).');
      return;
    }
    const deps = dependencias();
    const config = await deps.reposConfig.leer(guildId);
    await deps.reposConfig.aplicar(guildId, { escalones });
    await registrarCambio({ guildId, moderadorId: interaction.user.id, campo: 'escalation', detalle: 'personalizada', cliente: interaction.client, logger: deps.logger, config });
    await respond.ephemeralReply('✅ Política de sanciones personalizada guardada.');
  },
});

/** Botón de edición de excepciones. */
export const configExcepciones = defineButtonHandler({
  customId: buildCustomId({ namespace: 'config', name: 'excepciones', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    if (interaction.guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    await respond.showModal(
      new ModalBuilder()
        .setCustomId(buildCustomId({ namespace: 'config', name: 'excepciones-modal', version: 'v1' }))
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
      .setPlaceholder('Ids separados por espacios o comas')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false),
  );
}

/** Envío de excepciones desde /config. */
export const configExcepcionesModal = defineModalHandler({
  customId: buildCustomId({ namespace: 'config', name: 'excepciones-modal', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    const usuarios = parsearIds(interaction.fields.getTextInputValue('usuarios'));
    const roles = parsearIds(interaction.fields.getTextInputValue('roles'));
    const canales = parsearIds(interaction.fields.getTextInputValue('canales'));
    if (usuarios === null || roles === null || canales === null) {
      await respond.ephemeralReply('Alguno de los valores no es un id válido de Discord (17–20 dígitos).');
      return;
    }
    const deps = dependencias();
    const config = await deps.reposConfig.leer(guildId);
    await deps.reposConfig.aplicar(guildId, {
      excludedUsers: usuarios,
      excludedRoles: roles,
      excludedChannels: canales,
    });
    await registrarCambio({
      guildId,
      moderadorId: interaction.user.id,
      campo: 'excepciones',
      detalle: `${usuarios.length} usuarios · ${roles.length} roles · ${canales.length} canales`,
      cliente: interaction.client,
      logger: deps.logger,
      config,
    });
    await respond.ephemeralReply('✅ Excepciones de moderación actualizadas.');
  },
});

function parsearPolitica(fields: { getTextInputValue(id: string): string }): readonly Escalon[] | null {
  const escalones: Escalon[] = [{ at: 1, action: 'none' }];
  for (const paso of [2, 3, 4, 5]) {
    const texto = fields.getTextInputValue(`paso-${paso}`).trim().toLowerCase();
    if (texto === '' || texto === 'nada' || texto === 'none') {
      continue;
    }
    if (texto === 'kick' || texto === 'ban') {
      escalones.push({ at: paso, action: texto });
      continue;
    }
    const m = /^timeout\s+(\d+)\s*(s|m|h|d)$/.exec(texto);
    if (m === null) {
      return null;
    }
    const unidades: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
    const ms = Number(m[1]) * (unidades[m[2] ?? ''] ?? 0);
    if (ms > 28 * 86_400_000) {
      return null;
    }
    escalones.push({ at: paso, action: 'timeout', durationMs: ms });
  }
  try {
    return validarEscalones(escalones, 'formulario de configuración');
  } catch {
    return null;
  }
}

function parsearIds(texto: string): string[] | null {
  const limpio = texto.replace(/[<>@!&#/]/g, ' ').trim();
  if (limpio === '') {
    return [];
  }
  const partes = limpio.split(/[\s,]+/).filter((p) => p !== '');
  return partes.every((p) => PATRON_SNOWFLAKE.test(p)) ? partes : null;
}
