import { Events } from 'discord.js';
import { defineEvent } from '@framework/events';
import { s } from '@framework/validation';
import { errorMessage } from '@framework/shared';
import type { Logger } from '@framework/logger';
import { defineModule } from '../define';
import type { ModuleDefinition } from '../types';
import { createGuildRegistryStore } from './store';

/** Configuración del Guild Registry por instancia de bot. */
export interface GuildRegistryConfig {
  /** Registro activo (predeterminado `true`). Desactivado: sin listeners ni escrituras. */
  readonly enabled: boolean;
}

/**
 * Guild Registry: módulo reutilizable del framework que registra y mantiene
 * actualizada la información básica de los servidores en los que está cada
 * bot — siempre en la base de datos propia del bot, nunca en una base
 * central compartida.
 *
 * - Activación configurable por bot (default `true`), validada con el
 *   mecanismo estándar de esquemas del framework. Sin variables de entorno.
 * - Altas idempotentes (`guildCreate`), actualizaciones que no pisan datos
 *   válidos con valores ausentes (`guildUpdate`) y salidas que conservan el
 *   registro completo (`guildDelete`).
 * - Sincronización al arrancar (`clientReady`) contra los servidores de la
 *   sesión: marca como ausentes los presentes que ya no están, sin borrar.
 * - Requiere el modelo `Guild` en el schema.prisma del bot (fragmento
 *   documentado en docs/MIGRATIONS.md).
 */
export const guildRegistryModule: ModuleDefinition<GuildRegistryConfig> = defineModule({
  id: 'guild-registry',
  version: '1.0.0',
  name: 'Guild Registry',
  description: 'Registro por bot de los servidores Discord en los que está presente.',
  configSchema: s.object({ enabled: s.boolean() }),
  defaultConfig: { enabled: true },
  setup({ config, registrations, database, logger }) {
    if (!config.enabled) {
      logger.info('Guild Registry desactivado por configuración: no se registra ni se escribe nada.');
      return;
    }
    if (database === undefined) {
      logger.error('Guild Registry requiere el servicio de base de datos del bot: el módulo queda inactivo.');
      return;
    }
    const store = createGuildRegistryStore(database);

    registrations.events.register(
      defineEvent({
        id: 'guild-registry-alta',
        name: Events.GuildCreate,
        async execute([guild], { logger: registro }) {
          try {
            const resultado = await store.registrarOActualizar(guild);
            registro.info(`Guild Registry: '${guild.name}' (${guild.id}) → ${resultado}.`);
          } catch (error) {
            registrarFallo(registro, 'registrar', guild.id, error);
          }
        },
      }),
    );

    registrations.events.register(
      defineEvent({
        id: 'guild-registry-salida',
        name: Events.GuildDelete,
        async execute([guild], { logger: registro }) {
          try {
            const cambio = await store.registrarSalida(guild.id);
            registro.info(
              cambio
                ? `Guild Registry: salida de ${guild.id}; el registro se conserva (isPresent=false).`
                : `Guild Registry: salida duplicada o desconocida de ${guild.id} (sin cambios).`,
            );
          } catch (error) {
            registrarFallo(registro, 'registrar la salida de', guild.id, error);
          }
        },
      }),
    );

    registrations.events.register(
      defineEvent({
        id: 'guild-registry-actualizacion',
        name: Events.GuildUpdate,
        async execute([, nueva], { logger: registro }) {
          try {
            await store.actualizarDatos(nueva);
          } catch (error) {
            registrarFallo(registro, 'actualizar', nueva.id, error);
          }
        },
      }),
    );

    registrations.events.register(
      defineEvent({
        id: 'guild-registry-sincronizacion',
        name: Events.ClientReady,
        async execute([client], { logger: registro }) {
          try {
            const resumen = await store.sincronizar([...client.guilds.cache.values()]);
            registro.info(
              `Guild Registry sincronizado: ${resumen.nuevos} nuevo(s), ${resumen.reingresos} reingreso(s), ` +
                `${resumen.actualizados} actualizado(s), ${resumen.marcadosAusentes} marcado(s) ausente(s).`,
            );
          } catch (error) {
            registrarFallo(registro, 'sincronizar', 'la sesión', error);
          }
        },
      }),
    );

    logger.info('Guild Registry activo: listeners de alta, salida, actualización y sincronización registrados.');
  },
  async start({ config, database, logger }) {
    if (!config.enabled || database === undefined) {
      return;
    }
    // Sonda de arranque: detecta a tiempo la falta del modelo Guild en el
    // esquema del bot (error explícito, no un fallo silencioso por evento).
    try {
      await createGuildRegistryStore(database).sondear();
      logger.info('Guild Registry: modelo Guild accesible en la base del bot.');
    } catch (error) {
      logger.error(
        `Guild Registry no puede consultar la tabla Guild (¿falta el fragmento del modelo en prisma/schema.prisma?): ${errorMessage(error)}`,
      );
    }
  },
});

function registrarFallo(logger: Logger, verbo: string, servidor: string, error: unknown): void {
  logger.warn(`Guild Registry: no se pudo ${verbo} '${servidor}': ${errorMessage(error)}`);
}
