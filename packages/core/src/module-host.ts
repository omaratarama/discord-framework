import type { Client } from 'discord.js';
import type { Logger } from '@framework/logger';
import type { CacheApi } from '@framework/cache';
import type { DatabaseClient, DatabaseService } from '@framework/database';
import { createModuleManager, type ModuleCapabilities, type ModuleDiscordAccess, type ModuleEntry, type ModuleManager } from '@framework/modules';
import type { BotServices } from './definition';
import type { PreparedDiscordFeatures } from './wiring';
import type { Transversales } from './transversal';

/** Acceso vivo al cliente de Discord para los módulos del bot. */
export class DiscordHolder implements ModuleDiscordAccess {
  private conexion: Client | null = null;

  get client(): Client | null {
    return this.conexion;
  }

  conectar(client: Client): void {
    this.conexion = client;
  }

  desconectar(): void {
    this.conexion = null;
  }
}

export interface ModuleHostOptions {
  readonly logger: Logger;
  readonly botId: string;
  readonly mode: 'development' | 'production';
  readonly env: Readonly<Record<string, unknown>>;
  readonly transversales: Transversales;
}

/**
 * Anfitrión de módulos de un bot: adapta los componentes preparados (registros,
 * autorizador, middleware vivo) y los sistemas transversales (planificador,
 * métricas, límites, gestión de errores) a las capacidades que el sistema de
 * módulos consume, y orquesta su ciclo de vida.
 */
export class ModuleHost {
  private readonly manager: ModuleManager;
  readonly discord: DiscordHolder = new DiscordHolder();
  private instalado = false;
  private conteo = 0;

  constructor(private readonly options: ModuleHostOptions) {
    this.manager = createModuleManager(options);
  }

  get services(): number {
    return this.manager.serviceCount;
  }

  get moduleCount(): number {
    return this.conteo;
  }

  stateOf(moduleId: string): string | undefined {
    return this.manager.stateOf(moduleId);
  }

  /** Instala y arranca los módulos activados del bot. */
  async install(entries: readonly ModuleEntry[], preparados: PreparedDiscordFeatures, services: BotServices): Promise<void> {
    if (this.instalado) {
      throw new Error('Los módulos ya están instalados en este bot.');
    }
    const { transversales } = this.options;
    const capacidades: ModuleCapabilities = {
      registrations: {
        commands: { register: (c) => preparados.registry.register(c), unregister: (n) => preparados.registry.unregister(n) },
        events: {
          register: (d) => preparados.events.register(d),
          unregister: (id) => preparados.events.unregister(id),
        },
        interactions: {
          register: (h) => preparados.router.register(h),
          unregister: (kind, customId) => preparados.router.unregister(kind, customId),
        },
        middleware: { use: (mw) => preparados.middleware.push(mw) },
      },
      permissions: {
        registerRole: (rol) => {
          const gestor = preparados.permissionManager;
          if (gestor === undefined) {
            throw new Error(
              "El módulo intentó registrar un rol pero el bot no configuró 'permissions' en su definición.",
            );
          }
          gestor.registerRole(rol);
        },
      },
      database: extraerDatabase(services, this.options.logger),
      cache: extraerCache(services, this.options.logger),
      discord: this.discord,
      env: this.options.env,
      scheduler: transversales.scheduler,
      metrics: transversales.metrics,
      cooldowns: transversales.cooldowns,
      rateLimiter: transversales.rateLimiter,
      errors: transversales.errorManager.vistaModulos(),
    };
    await this.manager.install(entries, capacidades);
    await this.manager.startAll();
    this.instalado = true;
    this.conteo = entries.filter((entrada) => entrada.enabled !== false).length;
    this.options.logger.info(
      `Módulos activos: ${this.conteo} (${this.manager.serviceCount} servicio(s) registrado(s)).`,
    );
  }

  /** Detiene todos los módulos en orden inverso con limpieza de registros. */
  async stop(): Promise<void> {
    if (!this.instalado) {
      return;
    }
    await this.manager.stopAll();
    this.discord.desconectar();
    this.instalado = false;
    this.conteo = 0;
  }
}

/** Crea el anfitrión de módulos de un bot. */
export function createModuleHost(options: ModuleHostOptions): ModuleHost {
  return new ModuleHost(options);
}

function extraerDatabase(services: BotServices, logger: Logger): DatabaseService<DatabaseClient> | undefined {
  const candidato = services['database'];
  if (candidato === undefined) {
    return undefined;
  }
  if (typeof (candidato as { getClient?: unknown }).getClient === 'function') {
    return candidato as DatabaseService<DatabaseClient>;
  }
  logger.warn("El servicio 'database' del bot no es un DatabaseService: los módulos funcionarán sin base de datos.");
  return undefined;
}

function extraerCache(services: BotServices, logger: Logger): CacheApi | undefined {
  const candidato = services['cache'];
  if (candidato === undefined) {
    return undefined;
  }
  if (typeof (candidato as { api?: unknown }).api === 'function') {
    return (candidato as unknown as { api(): CacheApi }).api();
  }
  logger.warn("El servicio 'cache' del bot no es un CacheService: los módulos funcionarán sin caché.");
  return undefined;
}
