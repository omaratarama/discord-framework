import { Events } from 'discord.js';
import { defineEvent } from '@framework/core';
import { procesarMensaje } from '../proteccion/motor';

/**
 * Listener de mensajes: alimenta el motor de protección (anti-spam,
 * menciones y filtros). El procesamiento es barato en la ruta rápida (una
 * configuración en caché) y los errores jamás rompen el listener.
 */
export const mensajeCreateListener = defineEvent({
  id: 'ralph-proteccion-mensajes',
  name: Events.MessageCreate,
  async execute([mensaje], { logger }) {
    if (mensaje.guild === null || mensaje.guildId === null) {
      return; // Mensajes directos: fuera del alcance de la moderación.
    }
    if (mensaje.system || mensaje.webhookId !== null || mensaje.author.bot) {
      return; // Sistemas, webhooks y bots: nunca objeto de protección.
    }
    await procesarMensaje({
      mensajeId: mensaje.id,
      guild: mensaje.guild,
      canalId: mensaje.channelId,
      autorId: mensaje.author.id,
      esBot: mensaje.author.bot,
      esWebhook: mensaje.webhookId !== null,
      miembro: mensaje.member,
      contenido: mensaje.content,
      usuariosMencionados: [...mensaje.mentions.users.keys()],
      mencionaEveryone: mensaje.mentions.everyone,
      t: mensaje.createdTimestamp,
      borrar: async () => {
        await mensaje.delete();
      },
    });
    void logger;
  },
});
