/** Error base del planificador. */
export class SchedulerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SchedulerError';
  }
}

/** Definición de tarea mal configurada (id, programación o zona horaria). */
export class SchedulerConfigError extends SchedulerError {
  constructor(message: string) {
    super(message);
    this.name = 'SchedulerConfigError';
  }
}

/** Registro inválido de tarea (id duplicado, planificador ya iniciado...). */
export class TaskRegistrationError extends SchedulerError {
  constructor(message: string) {
    super(message);
    this.name = 'TaskRegistrationError';
  }
}
