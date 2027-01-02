import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { buildCustomId, defineButtonHandler, defineModalHandler, defineSelectHandler } from '@framework/core';
import { dependencias } from '../dependencias';
import { registrarCambio } from './config-handlers';
import { CLAVES_EDITABLES, validarProteccion, type SistemaProteccion } from '../proteccion/tipos';
import { embedSistema } from './proteccion-ui';
import { invalidarConfigProteccion } from '../proteccion/motor';

const PERMISO = ['ralph.config'];
const MENSAJE_PERMISO = 'Solo un Administrador de Ralph puede configurar la protección.';

const SISTEMAS_VALIDOS = new Set(['antispam', 'menciones', 'filtros', 'antiraid', 'emergencia']);

/** Menú del sistema: muestra sus valores y el botón del formulario de edición. */
export const configProteccion = defineSelectHandler({
  customId: buildCustomId({ namespace: 'config', name: 'proteccion', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    const sistema = interaction.values[0];
    if (guildId === null || sistema === undefined || !SISTEMAS_VALIDOS.has(sistema)) {
      await respond.ephemeralReply('Sistema de protección desconocido.');
      return;
    }
    const config = await dependencias().reposConfig.leer(guildId);
    if (config === null) {
      await respond.ephemeralReply('Este servidor no tiene Ralph configurado: ejecuta /setup primero.');
      return;
    }
    const valores = config.protection[sistema as SistemaProteccion] as unknown as Readonly<Record<string, unknown>>;
    await respond.deferUpdate();
    await respond.editReply({
      embeds: [embedSistema(sistema, valores)],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(buildCustomId({ namespace: 'config', name: 'proteccion-form', version: 'v1' }))
            .setLabel('Editar con formulario')
            .setStyle(ButtonStyle.Primary),
        ),
      ],
    });
  },
});

/** Abre el formulario de edición del sistema (la primera línea lo declara). */
export const configProteccionForm = defineButtonHandler({
  customId: buildCustomId({ namespace: 'config', name: 'proteccion-form', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    if (interaction.guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    await respond.showModal(
      new ModalBuilder()
        .setCustomId(buildCustomId({ namespace: 'config', name: 'proteccion-modal', version: 'v1' }))
        .setTitle('Editar sistema de protección')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
              .setCustomId('valores')
              .setLabel('sistema=... y clave=valor por línea')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true),
          ),
        ),
    );
  },
});

/**
 * Envío del formulario: primera línea `sistema=<nombre>`; el resto,
 * `clave=valor` (listas como [a, b]). Se valida estrictamente y se persiste
 * solo si TODO es válido; nada queda a medias.
 */
export const configProteccionModal = defineModalHandler({
  customId: buildCustomId({ namespace: 'config', name: 'proteccion-modal', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    const deps = dependencias();
    const config = await deps.reposConfig.leer(guildId);
    if (config === null) {
      await respond.ephemeralReply('Este servidor no tiene Ralph configurado: ejecuta /setup primero.');
      return;
    }
    const texto = interaction.fields.getTextInputValue('valores');
    const analisis = analizarFormulario(texto);
    if (typeof analisis === 'string') {
      await respond.ephemeralReply(analisis);
      return;
    }
    const { sistema, cambios } = analisis;
    const clavesValidas = new Set(CLAVES_EDITABLES[sistema]);
    for (const clave of Object.keys(cambios)) {
      if (!clavesValidas.has(clave)) {
        await respond.ephemeralReply(`La clave '${clave}' no existe en el sistema '${sistema}'. Claves: ${CLAVES_EDITABLES[sistema].join(', ')}.`);
        return;
      }
    }
    // Se parte de la configuración actual y se aplica solo este sistema.
    const actual = config.protection as unknown as Record<string, unknown>;
    const combinado: Record<string, unknown> = { ...actual, [sistema]: { ...(actual[sistema] as Record<string, unknown>), ...cambios } };
    let nueva;
    try {
      nueva = validarProteccion(combinado, 'formulario de /config');
    } catch (error) {
      await respond.ephemeralReply(`No se guardó nada: ${error instanceof Error ? error.message : 'valores inválidos.'}`);
      return;
    }
    await deps.reposConfig.aplicar(guildId, { protection: nueva });
    invalidarConfigProteccion(guildId);
    await registrarCambio({
      guildId,
      moderadorId: interaction.user.id,
      campo: `proteccion.${sistema}`,
      detalle: Object.entries(cambios).map(([k, v]) => `${k}=${Array.isArray(v) ? `[${v.join(' ')}]` : String(v)}`).join(' · ').slice(0, 900),
      cliente: interaction.client,
      logger: deps.logger,
      config,
    });
    await respond.ephemeralReply(`✅ Sistema **${sistema}** guardado y validado (la protección usa los valores nuevos de inmediato).`);
  },
});

function analizarFormulario(texto: string): { readonly sistema: SistemaProteccion; readonly cambios: Record<string, unknown> } | string {
  const lineas = texto.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  if (lineas.length === 0) {
    return 'Formulario vacío: escribe sistema=<nombre> y al menos una clave=valor.';
  }
  const [primera, ...resto] = lineas;
  const declaracion = /^sistema=([a-z]+)$/.exec(primera ?? '');
  if (declaracion === null) {
    return "La primera línea debe declarar el sistema: sistema=antispam|menciones|filtros|antiraid|emergencia.";
  }
  const sistema = declaracion[1] as SistemaProteccion;
  if (!SISTEMAS_VALIDOS.has(sistema)) {
    return `Sistema desconocido '${sistema}': usa antispam, menciones, filtros, antiraid o emergencia.`;
  }
  const cambios: Record<string, unknown> = {};
  for (const linea of resto) {
    const coincidencia = /^([a-zA-Z]+)=(.*)$/.exec(linea);
    if (coincidencia === null) {
      return `Línea no reconocida '${linea.slice(0, 60)}': usa clave=valor.`;
    }
    const clave = coincidencia[1] ?? '';
    let valor: unknown = coincidencia[2] ?? '';
    const lista = /^\[(.*)\]$/.exec(String(valor));
    if (lista !== null) {
      valor = (lista[1] ?? '').split(/[,\s]+/).filter((p) => p !== '');
    } else if (valor === 'true' || valor === 'false') {
      valor = valor === 'true';
    } else if (/^-?\d+(\.\d+)?$/.test(String(valor))) {
      valor = Number(valor);
    }
    cambios[clave] = valor;
  }
  return { sistema, cambios };
}
