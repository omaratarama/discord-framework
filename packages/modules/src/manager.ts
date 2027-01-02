import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import type { Validator } from '@framework/validation';
import { ModuleDependencyError, ModuleLifecycleError, ModuleRegistrationError } from './errors';
import { resolveModules } from './resolver';
import { ServiceRegistry } from './services';
import { ContextStore, type Huella } from './contexts';
import type { ModuleCapabilities, ModuleContext, ModuleDefinition, ModuleEntry, ModuleState } from './types';

export interface ModuleManagerConfig {
  readonly logger: Logger;
  readonly botId: string;
  readonly mode: 'development' | 'production';
}

/**
 * Gestor de módulos de un bot (instancia por bot, sin estado compartido):
 * valida configuraciones, resuelve dependencias, ejecuta setup/start en orden
 * y stop en orden inverso, con limpieza exacta de lo que cada módulo registró
 * si algo falla. Los errores de limpieza nunca ocultan el original.
 */
export class ModuleManager {
  private readonly huellas = new Map<string, Huella>();
  private readonly definiciones = new Map<string, ModuleDefinition<never>>();
  private readonly registros: ServiceRegistry = new ServiceRegistry();
  private readonly contextos: ContextStore;
  private capacidades: ModuleCapabilities | undefined;
  private instaladas: readonly ModuleEntry[] = [];

  constructor(private readonly config: ModuleManagerConfig) {
    this.contextos = new ContextStore(this.registros);
  }

  get serviceCount(): number {
    return this.registros.size;
  }

  stateOf(moduleId: string): ModuleState | undefined {
    return this.huellas.get(moduleId)?.estado;
  }

  /**
   * Instala los módulos activados: valida ids duplicados y configuraciones,
   * resuelve dependencias y ejecuta `setup` en orden. Ante cualquier fallo
   * revierte (en orden inverso) lo ya instalado y propaga el error original.
   */
  async install(entries: readonly ModuleEntry[], capabilities: ModuleCapabilities): Promise<void> {
    if (this.instaladas.length > 0) {
      throw new ModuleRegistrationError('Los módulos ya están instalados en este gestor.');
    }
    const activos = entries.filter((entrada) => entrada.enabled !== false);
    const ids = new Set<string>();
    for (const entrada of activos) {
      const id = entrada.module.id;
      if (ids.has(id)) {
        throw new ModuleRegistrationError(`El módulo '${id}' está activado dos veces en este bot.`);
      }
      ids.add(id);
    }
    const ordenadas = resolveModules(entries);
    this.capacidades = capabilities;
    this.registros.configurar({
      contextFor: (providerId): unknown => this.contextos.de(providerId),
      isAuthorized: (consumerId, providerId): boolean => {
        const dependencias = this.definiciones.get(consumerId)?.dependencies ?? [];
        return dependencias.some((dependencia) => dependencia.id === providerId);
      },
    });
    this.instaladas = ordenadas;

    for (const entrada of ordenadas) {
      const definicion = entrada.module as ModuleDefinition<never>;
      this.definiciones.set(definicion.id, definicion);
      this.huellas.set(definicion.id, { comandos: [], eventos: [], handlers: [], estado: 'registered' });
    }
    try {
      for (const entrada of ordenadas) {
        const definicion = entrada.module as ModuleDefinition<never>;
        const config = this.validarConfig(definicion, entrada.config);
        const huella = this.huella(definicion.id);
        const contexto = this.contextos.crear(
          definicion,
          config,
          capabilities,
          huella,
          { logger: this.config.logger, botId: this.config.botId, mode: this.config.mode },
        );
        huella.estado = 'installed';
        await this.ejecutar(definicion, 'setup', contexto);
      }
    } catch (error) {
      const original = error instanceof ModuleLifecycleError && error.cause !== undefined ? error.cause : error;
      await this.revertirInstalacion();
      throw original;
    }
    this.config.logger.info(
      `Módulos instalados: ${this.instaladas.map((entrada) => entrada.module.id).join(', ') || 'ninguno'}.`,
    );
  }

  /** Inicia los módulos en orden de dependencia; ante fallo, detiene lo alcanzado. */
  async startAll(): Promise<void> {
    for (const entrada of this.instaladas) {
      const definicion = entrada.module as ModuleDefinition<never>;
      if (this.huella(definicion.id).estado !== 'installed') {
        continue;
      }
      try {
        await this.ejecutar(definicion, 'start', this.contextoDe(definicion.id));
        this.huella(definicion.id).estado = 'started';
      } catch (error) {
        this.config.logger.error(`El módulo '${definicion.id}' falló al iniciar: ${errorMessage(error)}`);
        await this.stopAll(); // revierte los ya iniciados, sin ocultar el original
        throw error;
      }
    }
  }

  /** Detiene los módulos en orden inverso; completa el apagado incluso con errores. */
  async stopAll(): Promise<void> {
    const fallos: unknown[] = [];
    for (const entrada of [...this.instaladas].reverse()) {
      const definicion = entrada.module as ModuleDefinition<never>;
      const huella = this.huellas.get(definicion.id);
      if (huella === undefined || huella.estado === 'stopped') {
        continue;
      }
      try {
        await this.ejecutar(definicion, 'stop', this.contextoDe(definicion.id));
      } catch (error) {
        fallos.push(error);
        this.config.logger.error(`Error al detener '${definicion.id}': ${errorMessage(error)}`);
      }
      this.retirarRegistro(definicion.id);
      huella.estado = 'stopped';
    }
    if (fallos.length > 0) {
      throw new ModuleLifecycleError(`La detección de módulos encontró ${fallos.length} error(es).`);
    }
  }

  private ejecutar(definicion: ModuleDefinition<never>, fase: 'setup' | 'start' | 'stop', contexto: ModuleContext<never>): Promise<void> {
    const hook = definicion[fase];
    if (hook === undefined) {
      return Promise.resolve();
    }
    return Promise.resolve(hook.call(definicion, contexto)).catch((error: unknown) => {
      throw new ModuleLifecycleError(`La fase '${fase}' del módulo '${definicion.id}' falló: ${errorMessage(error)}`, {
        cause: error,
      });
    });
  }

  private validarConfig(definicion: ModuleDefinition<never>, config: unknown): unknown {
    if (definicion.configSchema === undefined) {
      if (config !== undefined) {
        throw new ModuleRegistrationError(
          `El módulo '${definicion.id}' no declara 'configSchema' pero recibió configuración en este bot.`,
        );
      }
      return undefined;
    }
    const combinada = { ...((definicion.defaultConfig ?? {}) as object), ...((config ?? {}) as object) };
    const resultado = (definicion.configSchema as Validator<unknown>).validate(combinada);
    if (!resultado.ok) {
      const detalle = resultado.issues.map((issue) => `${issue.path || '(raíz)'}: ${issue.message}`).join('; ');
      throw new ModuleRegistrationError(`Configuración inválida del módulo '${definicion.id}': ${detalle}`);
    }
    return resultado.value;
  }

  private huella(moduleId: string): Huella {
    const huella = this.huellas.get(moduleId);
    if (huella === undefined) {
      throw new ModuleDependencyError(`El módulo '${moduleId}' no está instalado en este bot.`);
    }
    return huella;
  }

  private contextoDe(moduleId: string): ModuleContext<never> {
    const contexto = this.contextos.de(moduleId);
    if (contexto === undefined) {
      throw new ModuleDependencyError(`El contexto del módulo '${moduleId}' no está disponible.`);
    }
    return contexto as ModuleContext<never>;
  }

  /** Limpieza exacta del módulo: comandos, eventos, handlers y servicios propios. */
  private retirarRegistro(moduleId: string): void {
    const huella = this.huellas.get(moduleId);
    if (huella === undefined) {
      return;
    }
    const registraciones = this.capacidades?.registrations;
    if (registraciones !== undefined) {
      for (const nombre of huella.comandos) {
        registraciones.commands.unregister(nombre);
      }
      for (const id of huella.eventos) {
        registraciones.events.unregister(id);
      }
      for (const handler of huella.handlers) {
        registraciones.interactions.unregister(handler.kind, handler.customId);
      }
    }
    this.registros.removeByProvider(moduleId);
    // Las tareas del módulo se cancelan por propietario: sin temporizadores huérfanos.
    this.capacidades?.scheduler?.cancelByOwner(moduleId);
    this.contextos.eliminar(moduleId);
    this.definiciones.delete(moduleId);
  }

  private async revertirInstalacion(): Promise<void> {
    const fallos: unknown[] = [];
    for (const entrada of [...this.instaladas].reverse()) {
      const definicion = entrada.module as ModuleDefinition<never>;
      const huella = this.huellas.get(definicion.id);
      if (huella === undefined) {
        continue;
      }
      try {
        // setup completado (installed) o iniciado (started): stop libera lo registrado.
        if (huella.estado === 'started' || huella.estado === 'installed') {
          await this.ejecutar(definicion, 'stop', this.contextoDe(definicion.id));
        }
      } catch (error) {
        fallos.push(error);
        this.config.logger.error(`Error al revertir '${definicion.id}': ${errorMessage(error)}`);
      }
      this.retirarRegistro(definicion.id);
      huella.estado = 'stopped';
    }
    this.instaladas = [];
    if (fallos.length > 0) {
      this.config.logger.error(`La reversión de módulos registró ${fallos.length} error(es) adicionales.`);
    }
  }
}

/** Crea un gestor de módulos aislado para un bot. */
export function createModuleManager(config: ModuleManagerConfig): ModuleManager {
  return new ModuleManager(config);
}
