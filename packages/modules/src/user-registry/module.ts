import { Events } from 'discord.js';
import { defineEvent } from '@framework/events';
import { s } from '@framework/validation';
import { errorMessage } from '@framework/shared';
import type { Logger } from '@framework/logger';
import { defineModule } from '../define';
import type { ModuleDefinition } from '../types';
import { createUserRegistryStore, type UserGuildRegistro } from './store';

/** Configuración del User Registry por instancia de bot. */
export interface UserRegistryConfig {
  /** Registro inactivo por defecto: sin listeners ni escrituras. */
  readonly enabled: boolean;
}

/**
 * User Registry: módulo reutilizable del framework que mantiene un registro
 * global de los usuarios de Discord observados por el bot, con sus
 * pertenencias por servidor — siempre en la base de datos propia del bot.
 *
 * - `enabled: false` por defecto; activable por instancia de bot.
 * - Un usuario tiene UN registro principal aunque participe en varios
 *   servidores; cada (usuario, servidor) es una relación con historial.
 * - Eventos: `guildMemberAdd` (alta de usuario y pertenencia), `guildMember
 *   Remove` (pertenencia inactiva; el registro global se conserva),
 *   `guildMemberUpdate` (datos globales y de pertenencia, sin pisar valores
 *   ausentes) y `userUpdate` (datos globales del usuario).
 * - Sincronización en `clientReady`: por cada servidor de la sesión refresca
 *   las pertenencias presentes y marca inactivas las que ya no están.
 * - Requiere los modelos `User` y `UserGuild` en el schema.prisma del bot
 *   (fragmento documentado en docs/MIGRATIONS.md).
 */
export const userRegistryModule: ModuleDefinition<UserRegistryConfig> = defineModule({
  id: 'user-registry',
  version: '1.0.0',
  name: 'User Registry',
  description: 'Registro por bot de usuarios de Discord y sus pertenencias a servidores.',
  configSchema: s.object({ enabled: s.boolean() }),
  defaultConfig: { enabled: false },
  setup({ config, registrations, database, logger }) {
    if (!config.enabled) {
      logger.info('User Registry desactivado por configuración: no se registra ni se escribe nada.');
      return;
    }
    if (database === undefined) {
      logger.error('User Registry requiere el servicio de base de datos del bot: el módulo queda inactivo.');
      return;
    }
    const store = createUserRegistryStore(database);

    registrations.events.register(
      defineEvent({
        id: 'user-registry-entrada',
        name: Events.GuildMemberAdd,
        async execute([miembro], { logger: registro }) {
          try {
            await store.registrarOMiembro(
              {
                id: miembro.user.id,
                username: miembro.user.username,
                globalName: miembro.user.globalName ?? null,
                discriminator: miembro.user.discriminator,
                avatar: miembro.user.avatar,
                isBot: miembro.user.bot,
              },
              {
                userId: miembro.user.id,
                guildId: miembro.guild.id,
                nickname: miembro.nickname,
                joinedAtDiscord: miembro.joinedAt,
              },
            );
          } catch (error) {
            fallo(registro, 'registrar la entrada de', miembro.user.id, error);
          }
        },
      }),
    );

    registrations.events.register(
      defineEvent({
        id: 'user-registry-salida',
        name: Events.GuildMemberRemove,
        async execute([miembro], { logger: registro }) {
          try {
            const cambio = await store.registrarSalida(miembro.user.id, miembro.guild.id);
            registro.info(
              cambio
                ? `User Registry: ${miembro.user.id} salió de ${miembro.guild.id}; pertenencia inactiva (registro global intacto).`
                : `User Registry: salida duplicada o desconocida de ${miembro.user.id} en ${miembro.guild.id}.`,
            );
          } catch (error) {
            fallo(registro, 'registrar la salida de', miembro.user.id, error);
          }
        },
      }),
    );

    registrations.events.register(
      defineEvent({
        id: 'user-registry-miembro-cambiado',
        name: Events.GuildMemberUpdate,
        async execute([viejo, nuevo], { logger: registro }) {
          try {
            await store.registrarOMiembro(
              {
                id: nuevo.user.id,
                ...(nuevo.user.username !== viejo.user.username ? { username: nuevo.user.username } : {}),
                ...(nuevo.nickname !== viejo.nickname || nuevo.user.globalName !== viejo.user.globalName
                  ? { globalName: nuevo.user.globalName ?? null }
                  : {}),
                ...(nuevo.user.avatar !== viejo.user.avatar ? { avatar: nuevo.user.avatar } : {}),
              },
              {
                userId: nuevo.user.id,
                guildId: nuevo.guild.id,
                ...(nuevo.nickname !== viejo.nickname ? { nickname: nuevo.nickname } : {}),
              },
            );
          } catch (error) {
            fallo(registro, 'actualizar a', nuevo.user.id, error);
          }
        },
      }),
    );

    registrations.events.register(
      defineEvent({
        id: 'user-registry-usuario-cambiado',
        name: Events.UserUpdate,
        async execute([viejo, nuevo], { logger: registro }) {
          try {
            // Solo los campos que de verdad cambiaron: sin escrituras
            // innecesarias y sin pisar nada con valores ausentes.
            await store.actualizarUsuario({
              id: nuevo.id,
              ...(nuevo.username !== viejo.username ? { username: nuevo.username } : {}),
              ...(nuevo.globalName !== viejo.globalName ? { globalName: nuevo.globalName ?? null } : {}),
              ...(nuevo.discriminator !== viejo.discriminator ? { discriminator: nuevo.discriminator } : {}),
              ...(nuevo.avatar !== viejo.avatar ? { avatar: nuevo.avatar } : {}),
            });
          } catch (error) {
            fallo(registro, 'actualizar al usuario', nuevo.id, error);
          }
        },
      }),
    );

    registrations.events.register(
      defineEvent({
        id: 'user-registry-sincronizacion',
        name: Events.ClientReady,
        async execute([client], { logger: registro }) {
          try {
            for (const guild of client.guilds.cache.values()) {
              const miembros = [...guild.members.cache.values()];
              const registros: UserGuildRegistro[] = miembros.map((m) => ({
                userId: m.id,
                guildId: guild.id,
                nickname: m.nickname,
                joinedAtDiscord: m.joinedAt,
              }));
              const resumen = await store.sincronizarServidor(guild.id, registros);
              registro.info(
                `User Registry '${guild.id}': ${resumen.nuevos} nuevos, ${resumen.actualizados} actualizados, ` +
                  `${resumen.reingresos} reingresos, ${resumen.salidas} marcados ausentes.`,
              );
            }
          } catch (error) {
            fallo(registro, 'sincronizar', 'la sesión', error);
          }
        },
      }),
    );

    logger.info('User Registry activo: entrada, salida, cambios y sincronización registrados.');
  },
  async start({ config, database, logger }) {
    if (!config.enabled || database === undefined) {
      return;
    }
    try {
      await createUserRegistryStore(database).sondear();
      logger.info('User Registry: modelos User/UserGuild accesibles en la base del bot.');
    } catch (error) {
      logger.error(
        `User Registry no puede consultar la tabla User (¿falta el fragmento de modelos en prisma/schema.prisma?): ${errorMessage(error)}`,
      );
    }
  },
});

function fallo(logger: Logger, verbo: string, quien: string, error: unknown): void {
  logger.warn(`User Registry: no se pudo ${verbo} '${quien}': ${errorMessage(error)}`);
}
