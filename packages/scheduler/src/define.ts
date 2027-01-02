import { SchedulerConfigError } from './errors';
import { validarCron } from './cron';
import type { TaskDefinition } from './types';

const PATRON_ID = /^[a-z0-9][a-z0-9._:-]*$/;

/** Define una tarea programada con validación estructural. */
export function defineTask(definition: TaskDefinition): TaskDefinition {
  const { id, schedule } = definition;
  if (!PATRON_ID.test(id)) {
    throw new SchedulerConfigError(`El identificador de tarea '${id}' debe ser un slug (letras, números, puntos, guiones).`);
  }
  const modos = [schedule.intervalMs, schedule.at, schedule.cron].filter((modo) => modo !== undefined);
  if (modos.length !== 1) {
    throw new SchedulerConfigError(
      `La tarea '${id}' debe declarar exactamente uno de 'intervalMs', 'at' o 'cron' (se declararon ${modos.length}).`,
    );
  }
  if (schedule.intervalMs !== undefined && schedule.intervalMs <= 0) {
    throw new SchedulerConfigError(`El intervalo de la tarea '${id}' debe ser positivo (ms).`);
  }
  if (schedule.at !== undefined && !(schedule.at instanceof Date)) {
    throw new SchedulerConfigError(`La fecha 'at' de la tarea '${id}' debe ser un Date válido.`);
  }
  if (schedule.cron !== undefined && !validarCron(schedule.cron)) {
    throw new SchedulerConfigError(`La expresión cron '${schedule.cron}' de la tarea '${id}' no es válida (5 campos).`);
  }
  if (definition.timezone !== undefined && !esZonaValida(definition.timezone)) {
    throw new SchedulerConfigError(
      `La zona horaria '${definition.timezone}' de la tarea '${id}' no es una zona IANA válida (p. ej. 'Europe/Madrid') o 'UTC'.`,
    );
  }
  return definition;
}

/** Valida con la base de zonas IANA disponible en el runtime (Intl). */
function esZonaValida(zona: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zona });
    return true;
  } catch {
    return false;
  }
}
