import { SlashCommandBuilder } from 'discord.js';
import { defineCommand, type Responder } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { dependencias } from '../dependencias';
import { pasoRoles } from '../interacciones/pasos';

/** Lógica de arranque del asistente, compartida por /setup y /start. */
export async function arrancarAsistente(guildId: string, respond: Responder): Promise<void> {
  const config = await dependencias().reposConfig.leer(guildId);
  if (config !== null && config.setupComplete) {
    await respond.ephemeralReply(
      'Este servidor ya tiene Ralph configurado. Usa /config para consultar o modificar valores.',
    );
    return;
  }
  // Una configuración incompleta se continúa donde estaba: el paso 1 es
  // idempotente (aplica campos parciales sin duplicar nada).
  const paso = pasoRoles('admin', 1);
  await respond.ephemeralReply({ embeds: paso.embeds, components: paso.components });
}

/** Arranca el asistente guiado de configuración ( Administrador de Ralph). */
export const setupCommand = defineCommand({
  name: 'setup',
  data: new SlashCommandBuilder().setName('setup').setDescription('Asistente de configuración inicial de Ralph'),
  permissions: ['ralph.config'],
  denialMessage: 'Solo un Administrador de Ralph puede ejecutar el asistente de configuración.',
  async execute({ interaction, respond }) {
    if (interaction.guildId === null) {
      await respond.ephemeralReply('La configuración solo puede hacerse dentro de un servidor.');
      return;
    }
    await arrancarAsistente(interaction.guildId, respond);
  },
});

export const ayudaSetup: EntradaAyuda = {
  categoria: 'Configuración',
  sintaxis: '/setup',
  resumen: 'Asistente paso a paso: roles, canal de registros, sanciones y excepciones.',
  nivelMinimo: 'admin',
  ejemplos: ['/setup'],
  restricciones: ['Solo Administradores de Ralph.', 'Nada queda activo hasta confirmar el resumen final.'],
  errores: ['El servidor pendiente de configuración queda identificado: la autorización deniega todo.'],
};
