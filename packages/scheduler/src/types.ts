import type { Logger } from '@framework/logger';

/** Programación de una tarea: exactamente uno de intervalMs, at o cron. */
export interface TaskSchedule {
  /** Ejecución periódica cada N ms (la primera ocurre un intervalo después de registrar). */
  readonly intervalMs?: number;
  /** Ejecución única en una fecha concreta. */
  readonly at?: Date;
  /** Expresión cron de 5 campos (minuto hora día mes día-semana). */
  readonly cron?: string;
}

/** Contexto de ejecución de una tarea. */
export interface TaskContext {
  readonly taskId: string;
  readonly name: string | undefined;
  readonly logger: Logger;
  /** Momento programado de esta ejecución (puede diferir ms del real). */
  readonly runAt: Date;
  readonly botId: string;
}

/** Estado de una tarea registrada en el planificador. */
export type TaskState = 'registered' | 'scheduled' | 'paused' | 'running' | 'done' | 'cancelled';

/** Definición de una tarea programable. */
export interface TaskDefinition {
  /** Identificador único dentro del bot (slug). */
  readonly id: string;
  readonly name?: string;
  readonly schedule: TaskSchedule;
  /**
   * Zona horaria IANA para la programación (p. ej. 'Europe/Madrid'). Siempre
   * explícita: por defecto 'UTC'; nunca depende de la zona del sistema.
   */
  readonly timezone?: string;
  /** Ejecución única: la tarea se retira tras su primera ejecución. */
  readonly once?: boolean;
  /**
   * Las ejecuciones de una misma tarea nunca se solapan por diseño: el
   * siguiente disparo se programa cuando termina la ejecución en curso.
   */
  execute(context: TaskContext): void | Promise<void>;
}

/** Cerrojo de coordinación distribuida (p. ej. SET NX PX sobre Redis). */
export interface RunLock {
  tryAcquire(key: string, ttlMs: number): Promise<boolean>;
}

export interface SchedulerOptions {
  readonly logger: Logger;
  readonly botId?: string;
  /** Zona horaria por defecto de las tareas que no la declaren ('UTC' si se omite). */
  readonly timezone?: string;
  /** Cerrojo distribuido opcional: evita ejecuciones duplicadas entre instancias. */
  readonly coordination?: RunLock;
  /** TTL del cerrojo de ejecución; por defecto 60 s. */
  readonly lockTtlMs?: number;
  /** Gancho de resultado por ejecución (métricas, observabilidad). */
  readonly onTaskResult?: (info: TaskExecutionInfo) => void;
  /** Gancho de error de tarea (gestión centralizada de errores). */
  readonly onTaskError?: (info: TaskErrorInfo) => void;
}

export interface TaskExecutionInfo {
  readonly taskId: string;
  readonly outcome: 'ok' | 'error' | 'skipped';
  readonly durationMs: number;
  readonly runAt: Date;
  /** 'lock': otra instancia tomó esta ejecución (coordinación distribuida). */
  readonly skippedReason?: 'lock';
}

export interface TaskErrorInfo {
  readonly taskId: string;
  readonly runAt: Date;
  readonly error: unknown;
}
