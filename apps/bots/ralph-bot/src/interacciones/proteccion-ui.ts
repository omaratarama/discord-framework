import { ActionRowBuilder, EmbedBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder } from 'discord.js';
import { buildCustomId } from '@framework/core';

const SISTEMAS = [
  { valor: 'antispam', nombre: 'Anti-Spam / Anti-Flood', descripcion: 'Flood, repetición y flood multicanal.' },
  { valor: 'menciones', nombre: 'Control de menciones', descripcion: 'Exceso de menciones y @everyone/@here.' },
  { valor: 'filtros', nombre: 'Filtros de contenido', descripcion: 'Palabras, frases, invitaciones, enlaces y patrones.' },
  { valor: 'antiraid', nombre: 'Anti-Raid', descripcion: 'Incorporaciones masivas y cuentas recién creadas.' },
  { valor: 'emergencia', nombre: 'Modo de emergencia', descripcion: 'Medidas aplicables al activarlo.' },
] as const;

/** Menú de selección del sistema de protección a configurar. */
export function menuSistemasProteccion(): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(buildCustomId({ namespace: 'config', name: 'proteccion', version: 'v1' }))
    .setPlaceholder('Sistema de protección a configurar')
    .addOptions(
      ...SISTEMAS.map((s) =>
        new StringSelectMenuOptionBuilder().setValue(s.valor).setLabel(s.nombre).setDescription(s.descripcion),
      ),
    );
}

export function filaMenuProteccion(): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menuSistemasProteccion());
}

/** Embed de estado de todos los sistemas de protección del servidor. */
export function embedProteccion(config: { readonly protection: { antispam: { enabled: boolean }; menciones: { enabled: boolean }; filtros: { enabled: boolean }; antiraid: { enabled: boolean } } }): EmbedBuilder {
  const activo = (b: boolean): string => (b ? '🟢 activo' : '🔴 desactivado');
  return new EmbedBuilder()
    .setTitle('Sistemas de protección de Ralph')
    .setColor(0x5865f2)
    .setDescription('Elige un sistema para consultar sus valores y editarlo con el formulario. Todo se valida antes de guardarse.')
    .addFields(
      { name: 'Anti-Spam / Anti-Flood', value: activo(config.protection.antispam.enabled), inline: true },
      { name: 'Menciones', value: activo(config.protection.menciones.enabled), inline: true },
      { name: 'Filtros de contenido', value: activo(config.protection.filtros.enabled), inline: true },
      { name: 'Anti-Raid', value: activo(config.protection.antiraid.enabled), inline: true },
      { name: 'Modo de emergencia', value: 'medidas opt-in (se activa con /emergencia)', inline: false },
    );
}

/** Embed de detalle de un sistema con sus valores actuales. */
export function embedSistema(
  sistema: string,
  valores: Readonly<Record<string, unknown>>,
): EmbedBuilder {
  const encontrado = SISTEMAS.find((s) => s.valor === sistema);
  const lineas = Object.entries(valores).map(([clave, valor]) => {
    const representacion = Array.isArray(valor) ? `[${valor.join(', ')}]` : String(valor);
    return `**${clave}** = ${representacion}`.slice(0, 200);
  });
  return new EmbedBuilder()
    .setTitle(`Protección · ${encontrado?.nombre ?? sistema}`)
    .setColor(0x5865f2)
    .setDescription(
      lineas.length > 0 ? lineas.join('\n').slice(0, 3900) : '(sin valores)',
    );
}
