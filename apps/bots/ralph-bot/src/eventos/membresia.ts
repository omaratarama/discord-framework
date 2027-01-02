import { Events } from 'discord.js';
import { defineEvent } from '@framework/core';
import { procesarIncorporacion } from '../proteccion/motor';

/**
 * Listener de incorporaciones: alimenta el detector anti-raid y el control
 * de altas durante una emergencia activa.
 */
export const miembroAddListener = defineEvent({
  id: 'ralph-proteccion-incorporaciones',
  name: Events.GuildMemberAdd,
  async execute([miembro]) {
    await procesarIncorporacion({
      guild: miembro.guild,
      miembro,
      cuentaCreadaMs: miembro.user.createdTimestamp,
    });
  },
});
