import type { Logger } from '@framework/logger';
import { errorMessage } from '@framework/shared';
import { siguienteEjecucion } from './cron';
import type { RunLock, TaskContext, TaskDefinition, TaskExecutionInfo, TaskState } from './types';

/** Retardo máximo programable en un temporizador de Node (~24,8 días). */
const MAXIMO_RETARDO_MS = 2 ** 31 - 1;
/** Margen para considerar que la hora programada ya llegó. */
const MARGEN_MS = 5;

export interface TaskRunDeps {
  readonly logger: Logger;
  readonly botId: string;
  readonly timezone: string;
  readonly lock?: RunLock;
  readonly lockTtlMs: number;
  readonly onTaskResult?: (info: TaskExecutionInfo) => void;
  readonly onTaskError?: (info: { taskId: string; runAt: Date; error: unknown }) => void;
}

/**
 * Ejecución y temporización de una tarea: calcula la siguiente ejecución
 * (intervalo, fecha o cron en zona horaria explícita) y la encadena al
 * terminar la ejecución en curso, de modo que una misma tarea nunca se
 * solapa. Aísla sus errores. Los temporizadores largos se encadenan para no
 * desbordar el límite de Node.
 */
export class TaskRunner {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private proxima: Date | undefined;
  private enCurso = 0;
  private readonly promesas = new Set<Promise<void>>();
  private estado: TaskState = 'registered';

  constructor(
    private readonly tarea: TaskDefinition,
    private readonly deps: TaskRunDeps,
    private readonly logger: Logger,
  ) {}

  get id(): string {
    return this.tarea.id;
  }

  get state(): TaskState {
    return this.enCurso > 0 && this.estado !== 'cancelled' ? 'running' : this.estado;
  }

  /** Programa la próxima ejecución desde 'desde' (por defecto ahora). */
  programar(desde = new Date()): void {
    if (this.estado === 'done' || this.estado === 'cancelled') {
      return;
    }
    const proxima = this.calcularProxima(desde);
    if (proxima === null) {
      this.estado = 'done';
      this.logger.info(`La tarea '${this.tarea.id}' no tiene más ejecuciones futuras.`);
      return;
    }
    this.proxima = proxima;
    this.estado = 'scheduled';
    this.armar(proxima);
  }

  pausar(): boolean {
    if (this.estado !== 'scheduled') {
      return false;
    }
    this.limpiar();
    this.estado = 'paused';
    return true;
  }

  reanudar(): boolean {
    if (this.estado !== 'paused') {
      return false;
    }
    this.programar(new Date());
    return true;
  }

  cancelar(): void {
    this.limpiar();
    if (this.estado !== 'done') {
      this.estado = 'cancelled';
    }
  }

  /** Espera a que terminen las ejecuciones en curso (apagado limpio). */
  async finalizar(): Promise<void> {
    await Promise.allSettled([...this.promesas]);
  }

  private armar(proxima: Date): void {
    const retardo = Math.max(0, proxima.getTime() - Date.now());
    this.limpiar();
    this.timer = setTimeout(() => this.disparar(), Math.min(retardo, MAXIMO_RETARDO_MS));
  }

  private disparar(): void {
    const esperada = this.proxima?.getTime() ?? 0;
    if (esperada - Date.now() > MARGEN_MS) {
      // Despertar intermedio de un temporizador encadenado: todavía no toca.
      this.armar(this.proxima!);
      return;
    }
    const promesa = this.ejecutar(new Date(esperada));
    this.promesas.add(promesa);
    void promesa
      .catch((error: unknown) => {
        // Última línea de defensa: ninguna ejecución de tarea puede convertirse
        // en una promesa rechazada no manejada que derribe el proceso.
        this.logger.error(`Error no controlado alrededor de '${this.tarea.id}': ${errorMessage(error)}`);
      })
      .finally(() => {
        this.promesas.delete(promesa);
      });
  }

  private async ejecutar(runAt: Date): Promise<void> {
    const inicio = Date.now();
    // Contador defensivo: la cadena de temporizadores es secuencial, pero
    // programaciones externas durante una ejecución quedan serializadas.
    this.enCurso += 1;
    let ejecutada = false;
    try {
      if (this.deps.lock !== undefined) {
        const clave = `scheduler-lock:${this.tarea.id}:${runAt.toISOString()}`;
        const adquirido = await this.deps.lock.tryAcquire(clave, this.deps.lockTtlMs);
        if (!adquirido) {
          this.logger.debug(`La ejecución de '${this.tarea.id}' en ${runAt.toISOString()} la tomó otra instancia.`);
          this.reportar({ taskId: this.tarea.id, outcome: 'skipped', durationMs: Date.now() - inicio, runAt, skippedReason: 'lock' });
          return;
        }
      }
      ejecutada = true;
      const contexto: TaskContext = {
        taskId: this.tarea.id,
        name: this.tarea.name,
        logger: this.logger,
        runAt,
        botId: this.deps.botId,
      };
      try {
        await this.tarea.execute(contexto);
        this.reportar({ taskId: this.tarea.id, outcome: 'ok', durationMs: Date.now() - inicio, runAt });
      } catch (error) {
        this.logger.error(`Error en la tarea '${this.tarea.id}': ${errorMessage(error)}`);
        this.notificarError(runAt, error);
        this.reportar({ taskId: this.tarea.id, outcome: 'error', durationMs: Date.now() - inicio, runAt });
      }
    } finally {
      this.enCurso -= 1;
      this.reprogramarTrasEjecucion(ejecutada);
    }
  }

  private reprogramarTrasEjecucion(ejecutada: boolean): void {
    if (this.estado === 'cancelled' || this.estado === 'done') {
      return;
    }
    if (ejecutada && this.tarea.once === true) {
      this.estado = 'done';
      this.logger.info(`La tarea '${this.tarea.id}' era de ejecución única y queda retirada.`);
      return;
    }
    this.programar(new Date());
  }

  private reportar(info: TaskExecutionInfo): void {
    // Los ganchos de observación quedan protegidos: su fallo se registra y no
    // contamina la ejecución ni la reprogramación de la tarea.
    try {
      this.deps.onTaskResult?.(info);
    } catch (error) {
      this.logger.warn(`El observador de tareas falló para '${this.tarea.id}': ${errorMessage(error)}`);
    }
  }

  private notificarError(runAt: Date, error: unknown): void {
    try {
      this.deps.onTaskError?.({ taskId: this.tarea.id, runAt, error });
    } catch (errorInterno) {
      this.logger.warn(`El gancho de errores de tareas falló para '${this.tarea.id}': ${errorMessage(errorInterno)}`);
    }
  }

  private calcularProxima(desde: Date): Date | null {
    const { schedule } = this.tarea;
    if (schedule.intervalMs !== undefined) {
      return new Date(desde.getTime() + schedule.intervalMs);
    }
    if (schedule.at !== undefined) {
      return schedule.at.getTime() > desde.getTime() ? schedule.at : null;
    }
    if (schedule.cron !== undefined) {
      return siguienteEjecucion(schedule.cron, this.deps.timezone, desde);
    }
    return null;
  }

  private limpiar(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
