import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import { buildCustomId, defineButtonHandler, defineSelectHandler, type Responder } from '@framework/core';
import { dependencias } from '../dependencias';
import { POLITICAS } from '../persistencia/repositorio-config';
import { PROTECCION_DESACTIVADA, PROTECCION_RECOMENDADA } from '../proteccion/tipos';
import { pasoCanal, pasoExcepciones, pasoProteccion, pasoResumen, pasoRoles, pasoSanciones } from './pasos';

const PERMISO = ['ralph.config'];
const MENSAJE_PERMISO = 'Solo un Administrador de Ralph puede usar el asistente.';

/** Handler de selección de roles por nivel (los tres comparten la lógica). */
function handlerRoles(nivel: 'admin' | 'moderador' | 'ayudante', siguiente: () => ReturnType<typeof pasoRoles> | ReturnType<typeof pasoCanal>) {
  return defineSelectHandler({
    customId: buildCustomId({ namespace: 'setup', name: 'roles', version: 'v1', args: [nivel] }),
    permissions: PERMISO,
    denialMessage: MENSAJE_PERMISO,
    async handle({ interaction, respond }) {
      const guildId = interaction.guildId;
      if (guildId === null) {
        await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
        return;
      }
      const campo = nivel === 'admin' ? 'adminRoles' : nivel === 'moderador' ? 'moderatorRoles' : 'helperRoles';
      await dependencias().reposConfig.aplicar(guildId, { [campo]: interaction.values });
      await respond.deferUpdate();
      const pasoSiguiente = siguiente();
      await respond.editReply({ embeds: pasoSiguiente.embeds, components: pasoSiguiente.components });
    },
  });
}

export const asistenteRoles: ReturnType<typeof handlerRoles>[] = [
  handlerRoles('admin', () => pasoRoles('moderador', 2)),
  handlerRoles('moderador', () => pasoRoles('ayudante', 3)),
  handlerRoles('ayudante', () => pasoCanal()),
];

/** Paso 4: canal de registros. */
export const asistenteCanal = defineSelectHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'canal', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    const canal = interaction.values[0];
    if (guildId === null || canal === undefined) {
      await respond.ephemeralReply('Selecciona un canal de texto del servidor.');
      return;
    }
    await dependencias().reposConfig.aplicar(guildId, { logChannelId: canal });
    await respond.deferUpdate();
    const paso = pasoSanciones();
    await respond.editReply({ embeds: paso.embeds, components: paso.components });
  },
});

/** Paso 5: política preset o apertura del formulario personalizado. */
export const asistenteSanciones = defineSelectHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'sanciones', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    const valor = interaction.values[0];
    if (guildId === null || valor === undefined) {
      await respond.ephemeralReply('Selecciona una política inicial.');
      return;
    }
    await respond.deferUpdate();
    if (valor === 'personalizada') {
      await respond.editReply({
        content: 'Define cada paso de la política en el formulario:',
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(buildCustomId({ namespace: 'setup', name: 'form', version: 'v1' }))
              .setLabel('Abrir formulario')
              .setStyle(ButtonStyle.Primary),
          ),
        ],
      });
      return;
    }
    const politica = POLITICAS[valor];
    if (politica === undefined) {
      await respond.editReply('Política desconocida: vuelve a intentarlo.');
      return;
    }
    await dependencias().reposConfig.aplicar(guildId, { escalones: politica });
    const paso = pasoExcepciones();
    await respond.editReply({ embeds: paso.embeds, components: paso.components });
  },
});

/** Paso 6: sin excepciones → resumen. */
export const asistenteExcepcionesOmitir = defineButtonHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'excepciones-omitir', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    await respond.deferUpdate();
    const paso = pasoProteccion();
    await respond.editReply({ embeds: paso.embeds, components: paso.components });
  },
});

/** Paso 7: activar la protección recomendada y seguir al resumen. */
export const asistenteProteccionActivar = defineButtonHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'proteccion-activar', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    await dependencias().reposConfig.aplicar(guildId, { protection: PROTECCION_RECOMENDADA });
    await respond.deferUpdate();
    await irAlResumen(guildId, respond);
  },
});

/** Paso 7: sin protección automática (configurable más adelante). */
export const asistenteProteccionOmitir = defineButtonHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'proteccion-omitir', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    await dependencias().reposConfig.aplicar(guildId, { protection: PROTECCION_DESACTIVADA });
    await respond.deferUpdate();
    await irAlResumen(guildId, respond);
  },
});

async function irAlResumen(guildId: string, respond: Responder): Promise<void> {
  const config = await dependencias().reposConfig.leer(guildId);
  if (config === null) {
    await respond.editReply({ embeds: [], components: [] } as never);
    return;
  }
  const paso = pasoResumen(config);
  await respond.editReply({ embeds: paso.embeds, components: paso.components });
}

/** Guardar y activar: valida y marca la configuración como completa. */
export const asistenteGuardar = defineButtonHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'guardar', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    const deps = dependencias();
    const config = await deps.reposConfig.leer(guildId);
    if (config === null) {
      await respond.ephemeralReply('No hay configuración en curso: ejecuta /setup de nuevo.');
      return;
    }
    if (config.adminRoles.length === 0) {
      await respond.ephemeralReply(
        'Sin roles de Administrador de Ralph nadie podría administrar el bot (salvo el propietario del servidor y los Administradores de Discord, que siempre tienen acceso administrativo): asigna al menos un rol (paso 1).',
      );
      return;
    }
    // Guardado resistente a carreras: solo el primer guardado simultáneo
    // activa la configuración y registra el caso; los demás lo detectan.
    const activada = await deps.database.getClient().ralphGuildConfig.updateMany({
      where: { guildId, setupComplete: false },
      data: { setupComplete: true },
    });
    if (activada.count === 0) {
      await respond.deferUpdate();
      await respond.editReply({
        content: '✅ La configuración ya estaba guardada y activa (un guardado simultáneo la completó antes).',
        embeds: [],
        components: [],
      });
      return;
    }
    deps.proveedor.invalidar(guildId);
    await deps.reposCasos.registrar({
      guildId,
      moderatorId: interaction.user.id,
      type: 'config',
      reason: 'Configuración inicial completada con /setup',
      outcome: 'success',
      status: 'applied',
      metadata: { adminRoles: config.adminRoles.length, moderatorRoles: config.moderatorRoles.length, helperRoles: config.helperRoles.length },
    });
    await respond.deferUpdate();
    await respond.editReply({
      content: '✅ Configuración de Ralph guardada y activa para este servidor.',
      embeds: [],
      components: [],
    });
  },
});

/** Cancelar: descarta el asistente incompleto (sin configuraciones a medias). */
export const asistenteCancelar = defineButtonHandler({
  customId: buildCustomId({ namespace: 'setup', name: 'cancelar', version: 'v1' }),
  permissions: PERMISO,
  denialMessage: MENSAJE_PERMISO,
  async handle({ interaction, respond }) {
    const guildId = interaction.guildId;
    if (guildId === null) {
      await respond.ephemeralReply('El asistente solo funciona dentro de un servidor.');
      return;
    }
    const descartada = await dependencias().reposConfig.cancelarIncompleta(guildId);
    await respond.deferUpdate();
    await respond.editReply({
      content: descartada
        ? 'Asistente cancelado: no quedó ninguna configuración parcial guardada.'
        : 'Asistente cancelado (la configuración ya activa del servidor no se ha tocado).',
      embeds: [],
      components: [],
    });
  },
});
