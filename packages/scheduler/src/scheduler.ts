import type { HealthReport, ServiceLifecycle } from '@framework/shared';
import { TaskRegistrationError } from './errors';
import { defineTask } from './define';
import { TaskRunner, type TaskRunDeps } from './task-run';
import type { SchedulerOptions, TaskDefinition, TaskState } from './types';

interface Entrada {
  readonly runner: TaskRunner;
  readonly owner?: string;
}

/**
 * Planificador de tareas por bot: intervalos, fechas puntuales y expresiones
 * cron con zona horaria explícita, cancelación, pausa/reanudación, prevención
 * de solapamientos y coordinación opcional mediante un cerrojo distribuido.
 * Implementa ServiceLifecycle para integrarse en el arranque/apagado del bot.
 */
export class Scheduler implements ServiceLifecycle {
  private readonly tareas = new Map<string, Entrada>();
  private readonly dependencias: TaskRunDeps;
  private fase: 'created' | 'started' | 'stopped' = 'created';

  constructor(private readonly options: SchedulerOptions) {
    this.dependencias = {
      logger: options.logger,
      botId: options.botId ?? '',
      timezone: options.timezone ?? 'UTC',
      ...(options.coordination !== undefined ? { lock: options.coordination } : {}),
      lockTtlMs: options.lockTtlMs ?? 60_000,
      ...(options.onTaskResult !== undefined ? { onTaskResult: options.onTaskResult } : {}),
      ...(options.onTaskError !== undefined ? { onTaskError: options.onTaskError } : {}),
    };
  }

  get size(): number {
    return this.tareas.size;
  }

  taskIds(): readonly string[] {
    return [...this.tareas.keys()];
  }

  stateOf(id: string): TaskState | undefined {
    return this.tareas.get(id)?.runner.state;
  }

  /** Registra (y valida) una tarea; 'owner' la agrupa para limpieza por módulo. */
  register(task: TaskDefinition, owner?: string): this {
    if (this.fase === 'stopped') {
      throw new TaskRegistrationError('El planificador ya está detenido: no admite más tareas.');
    }
    const validada = defineTask(task);
    if (this.tareas.has(validada.id)) {
      throw new TaskRegistrationError(`La tarea '${validada.id}' ya está registrada en este planificador.`);
    }
    if (validada.schedule.at !== undefined && validada.schedule.at.getTime() <= Date.now()) {
      throw new TaskRegistrationError(`La fecha de la tarea '${validada.id}' ya pasó: declara un futuro.`);
    }
    const logger = this.options.logger.child(`task:${validada.id}`);
    const runner = new TaskRunner(validada, this.dependencias, logger);
    this.tareas.set(validada.id, { runner, ...(owner !== undefined ? { owner } : {}) });
    if (this.fase === 'started') {
      runner.programar();
    }
    return this;
  }

  async start(): Promise<void> {
    if (this.fase === 'stopped') {
      throw new TaskRegistrationError('El planificador está detenido y no puede reiniciarse.');
    }
    if (this.fase === 'started') {
      return;
    }
    this.fase = 'started';
    for (const entrada of this.tareas.values()) {
      entrada.runner.programar();
    }
    this.options.logger.info(`Planificador iniciado con ${this.tareas.size} tarea(s).`);
  }

  /** Detiene todas las tareas y espera las ejecuciones en curso: sin temporizadores huérfanos. */
  async stop(): Promise<void> {
    if (this.fase !== 'started') {
      this.fase = 'stopped';
      return;
    }
    this.fase = 'stopped';
    for (const entrada of this.tareas.values()) {
      entrada.runner.cancelar();
    }
    await Promise.all([...this.tareas.values()].map((entrada) => entrada.runner.finalizar()));
    this.tareas.clear();
    this.options.logger.info('Planificador detenido: temporizadores cancelados y ejecuciones finalizadas.');
  }

  cancel(id: string): boolean {
    const entrada = this.tareas.get(id);
    if (entrada === undefined) {
      return false;
    }
    entrada.runner.cancelar();
    this.tareas.delete(id);
    return true;
  }

  /** Cancela todas las tareas de un propietario (p. ej. un módulo que se detiene). */
  cancelByOwner(owner: string): number {
    let canceladas = 0;
    for (const [id, entrada] of this.tareas) {
      if (entrada.owner === owner) {
        entrada.runner.cancelar();
        this.tareas.delete(id);
        canceladas += 1;
      }
    }
    return canceladas;
  }

  pause(id: string): boolean {
    return this.tareas.get(id)?.runner.pausar() ?? false;
  }

  resume(id: string): boolean {
    return this.tareas.get(id)?.runner.reanudar() ?? false;
  }

  async health(): Promise<HealthReport> {
    return {
      healthy: this.fase !== 'stopped',
      detail: `${this.tareas.size} tarea(s), fase '${this.fase}'`,
    };
  }
}

/** Crea un planificador aislado por bot (zona horaria explícita, cerrojo opcional). */
export function createScheduler(options: SchedulerOptions): Scheduler {
  return new Scheduler(options);
}
