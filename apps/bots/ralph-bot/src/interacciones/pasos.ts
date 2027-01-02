import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { buildCustomId } from '@framework/core';
import type { ConfigRalph } from '../tipos';

const ID_CANCELAR = buildCustomId({ namespace: 'setup', name: 'cancelar', version: 'v1' });
const MENSAJE_CANCELAR = 'Puedes cancelar el asistente en cualquier momento con el botón «Cancelar».';

function embedPaso(paso: number, total: number, titulo: string, detalle: string): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle(`Configuración de Ralph — paso ${paso}/${total}`)
    .setDescription(`${titulo}\n\n${detalle}`)
    .setColor(0x5865f2);
}

function filaCancelar(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ID_CANCELAR).setLabel('Cancelar').setStyle(ButtonStyle.Danger),
  );
}

/** Paso 1–3: selección de roles reales del servidor para un nivel de Ralph. */
export function pasoRoles(
  nivel: 'admin' | 'moderador' | 'ayudante',
  numero: number,
): { readonly embeds: [EmbedBuilder]; readonly components: [ActionRowBuilder<RoleSelectMenuBuilder>, ActionRowBuilder<ButtonBuilder>] } {
  const titulos: Record<typeof nivel, string> = {
    admin: 'Roles de **Administrador de Ralph**',
    moderador: 'Roles de **Moderador**',
    ayudante: 'Roles de **Ayudante**',
  };
  const ayuda: Record<typeof nivel, string> = {
    admin: 'Acceso completo a configuración y moderación.',
    moderador: 'Acciones de moderación (sin configuración).',
    ayudante: 'Solo advertencias y consultas (opcional: puede quedar vacío).',
  };
  return {
    embeds: [
      embedPaso(
        numero,
        7,
        titulos[nivel],
        `${ayuda[nivel]}\n${MENSAJE_CANCELAR}\nUn rol con permisos nativos de Discord no concede nivel de Ralph: solo esta asignación.`,
      ),
    ],
    components: [
      new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'roles', version: 'v1', args: [nivel] }))
          .setPlaceholder(`Roles del nivel ${nivel}`)
          .setMinValues(nivel === 'ayudante' ? 0 : 1)
          .setMaxValues(10),
      ),
      filaCancelar(),
    ],
  };
}

/** Paso 4: canal de registros (o omitir). */
export function pasoCanal(): {
  readonly embeds: [EmbedBuilder];
  readonly components: [ActionRowBuilder<ChannelSelectMenuBuilder>, ActionRowBuilder<ButtonBuilder>];
} {
  return {
    embeds: [
      embedPaso(
        4,
        7,
        'Canal de registros de moderación',
        `Todas las acciones quedan auditadas ahí con embeds legibles.\n${MENSAJE_CANCELAR}`,
      ),
    ],
    components: [
      new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'canal', version: 'v1' }))
          .setChannelTypes(ChannelType.GuildText)
          .setPlaceholder('Canal de registros')
          .setMinValues(1)
          .setMaxValues(1),
      ),
      filaCancelar(),
    ],
  };
}

/** Paso 5: política inicial de sanciones progresivas. */
export function pasoSanciones(): {
  readonly embeds: [EmbedBuilder];
  readonly components: [ActionRowBuilder<StringSelectMenuBuilder>, ActionRowBuilder<ButtonBuilder>];
} {
  return {
    embeds: [
      embedPaso(
        5,
        7,
        'Política de sanciones progresivas',
        `Con cada advertencia activa se aplica el paso que le corresponda. Estándar:
• 1 advertencia: aviso · 2: timeout 5 min · 3: timeout 30 min · 4: expulsión · 5: baneo.
${MENSAJE_CANCELAR}`,
      ),
    ],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'sanciones', version: 'v1' }))
          .setPlaceholder('Política inicial')
          .addOptions(
            { label: 'Estándar', value: 'estandar', description: '1 aviso · 2 y 3 timeouts · 4 kick · 5 ban' },
            { label: 'Estricta', value: 'estricta', description: '1 timeout · 2 timeout 10m · 3 kick · 4 ban' },
            { label: 'Solo advertencias', value: 'ninguna', description: 'Sin sanciones automáticas' },
            { label: 'Personalizada…', value: 'personalizada', description: 'Define cada paso en un formulario' },
          ),
      ),
      filaCancelar(),
    ],
  };
}

/** Paso 6: excepciones de moderación (usuarios, roles y canales). */
export function pasoExcepciones(): {
  readonly embeds: [EmbedBuilder];
  readonly components: [ActionRowBuilder<ButtonBuilder>, ActionRowBuilder<ButtonBuilder>];
} {
  return {
    embeds: [
      embedPaso(
        6,
        7,
        'Excepciones de moderación (opcional)',
        `Usuarios, roles y canales que Ralph no sancionará. Las excepciones nunca habilitan acciones sobre el propietario ni saltan la jerarquía de Discord.\n${MENSAJE_CANCELAR}`,
      ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'excepciones', version: 'v1' }))
          .setLabel('Configurar excepciones')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'excepciones-omitir', version: 'v1' }))
          .setLabel('Sin excepciones')
          .setStyle(ButtonStyle.Secondary),
      ),
      filaCancelar(),
    ],
  };
}

/** Paso 7: protección automática (opcional, valores recomendados). */
export function pasoProteccion(): {
  readonly embeds: [EmbedBuilder];
  readonly components: [ActionRowBuilder<ButtonBuilder>, ActionRowBuilder<ButtonBuilder>];
} {
  return {
    embeds: [
      embedPaso(
        7,
        7,
        'Protección automática (opcional)',
        `Puedes activar ahora la protección recomendada (flood, repetición, menciones, invitaciones y anti-raid con
alertas para moderadores) o dejarla desactivada: siempre podrás activarla y ajustarla con **/config proteccion**.

• Recomendada: detecta y alerta; sanciona solo con eliminación o timeout moderados (nunca baneos automáticos).
• Desactivada: Ralph no actúa automáticamente sobre mensajes.`,
      ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'proteccion-activar', version: 'v1' }))
          .setLabel('Protección recomendada')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'proteccion-omitir', version: 'v1' }))
          .setLabel('Sin protección automática')
          .setStyle(ButtonStyle.Secondary),
      ),
      filaCancelar(),
    ],
  };
}

/** Resumen final con confirmación. */
export function pasoResumen(config: ConfigRalph): {
  readonly embeds: [EmbedBuilder];
  readonly components: [ActionRowBuilder<ButtonBuilder>];
} {
  const escalera =
    config.escalones.map((e) => `${e.at} → ${e.action}${e.action === 'timeout' ? ` (${Math.round((e.durationMs ?? 0) / 60_000)} min)` : ''}`).join(' · ') || 'sin política';
  return {
    embeds: [
      new EmbedBuilder()
        .setTitle('Configuración de Ralph — resumen')
        .setColor(0x57f287)
        .setDescription('Revisa la configuración antes de activarla. Nada queda activo hasta «Guardar».')
        .addFields(
          { name: 'Admin de Ralph', value: config.adminRoles.map((r) => `<@&${r}>`).join(' ') || '—' },
          { name: 'Moderadores', value: config.moderatorRoles.map((r) => `<@&${r}>`).join(' ') || '—' },
          { name: 'Ayudantes', value: config.helperRoles.map((r) => `<@&${r}>`).join(' ') || '—' },
          { name: 'Canal de registros', value: config.logChannelId !== null ? `<#${config.logChannelId}>` : 'sin canal' },
          { name: 'Sanciones', value: escalera.slice(0, 1000) },
          {
            name: 'Excepciones',
            value: `usuarios: ${config.excludedUsers.length} · roles: ${config.excludedRoles.length} · canales: ${config.excludedChannels.length}`,
          },
          {
            name: 'Protección automática',
            value: config.protection.antispam.enabled
              ? 'recomendada (alertas + medidas moderadas)'
              : 'desactivada (ajustable con /config proteccion)',
          },
        ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildCustomId({ namespace: 'setup', name: 'guardar', version: 'v1' }))
          .setLabel('Guardar y activar')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(ID_CANCELAR).setLabel('Cancelar').setStyle(ButtonStyle.Danger),
      ),
    ],
  };
}
