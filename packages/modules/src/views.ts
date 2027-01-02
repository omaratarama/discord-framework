import { ModuleDependencyError } from './errors';
import type { Scheduler, TaskDefinition, TaskState } from '@framework/scheduler';
import type { Counter, DurationObserver, Gauge, MetricSnapshot, MetricsRegistry } from '@framework/metrics';
import type { CooldownManager, RateLimiter } from '@framework/limits';
import type {
  ActionDescriptor,
  CooldownResult,
  RateLimitResult,
} from '@framework/limits';
import type { ModuleErrorsView, ModuleLimitsView, ModuleMetricsView, ModuleTasksView } from './types';

const PREFIJO_TAREA = 'mod';

/** Vista de tareas del módulo: ids acotados y cancelación al detener el módulo. */
export function vistaTareas(scheduler: Scheduler | undefined, moduleId: string): ModuleTasksView {
  const idCompleto = (taskId: string): string => `${PREFIJO_TAREA}:${moduleId}:${taskId}`;
  return {
    register: (task: TaskDefinition): void => {
      exigir(scheduler, moduleId, 'scheduler');
      scheduler!.register({ ...task, id: idCompleto(task.id) }, moduleId);
    },
    unregister: (taskId: string): boolean => exigir(scheduler, moduleId, 'scheduler') && scheduler!.cancel(idCompleto(taskId)),
    pause: (taskId: string): boolean => {
      if (scheduler === undefined) {
        return false;
      }
      return scheduler.pause(idCompleto(taskId));
    },
    resume: (taskId: string): boolean => {
      if (scheduler === undefined) {
        return false;
      }
      return scheduler.resume(idCompleto(taskId));
    },
    stateOf: (taskId: string): TaskState | undefined => scheduler?.stateOf(idCompleto(taskId)),
  };
}

/** Vista de métricas del módulo: nombres acotados a su propio espacio. */
export function vistaMetricas(metrics: MetricsRegistry | undefined, moduleId: string): ModuleMetricsView {
  const nombre = (base: string): string => `module.${moduleId}.${base}`;
  const etiquetas = (labels?: Readonly<Record<string, string>>): Readonly<Record<string, string>> => labels ?? {};
  return {
    counter: (name: string, labels?): Counter => {
      exigir(metrics, moduleId, 'metrics');
      return metrics!.counter(nombre(name), etiquetas(labels));
    },
    gauge: (name: string, labels?): Gauge => {
      exigir(metrics, moduleId, 'metrics');
      return metrics!.gauge(nombre(name), etiquetas(labels));
    },
    duration: (name: string, labels?): DurationObserver => {
      exigir(metrics, moduleId, 'metrics');
      return metrics!.duration(nombre(name), etiquetas(labels));
    },
    snapshot: (): readonly MetricSnapshot[] =>
      metrics?.snapshotDePrefijo(`module.${moduleId}.`) ?? [],
  };
}

/** Vista de límites del módulo: claves acotadas para no cruzar comandos del bot. */
export function vistaLimites(cooldowns: CooldownManager | undefined, rateLimiter: RateLimiter | undefined, moduleId: string): ModuleLimitsView {
  const accion = (action: ActionDescriptor): ActionDescriptor => ({
    commandName: `${PREFIJO_TAREA}:${moduleId}:${action.commandName}`,
    userId: action.userId,
    ...(action.guildId !== undefined ? { guildId: action.guildId } : {}),
  });
  return {
    cooldown: async (a, policy): Promise<CooldownResult> => {
      exigir(cooldowns, moduleId, 'cooldowns');
      return cooldowns!.consume(accion(a), policy);
    },
    cooldownRemaining: async (a, policy): Promise<number> => {
      exigir(cooldowns, moduleId, 'cooldowns');
      return cooldowns!.remaining(accion(a), policy);
    },
    cooldownReset: async (a, policy): Promise<boolean> => {
      exigir(cooldowns, moduleId, 'cooldowns');
      return cooldowns!.reset(accion(a), policy);
    },
    rateLimit: async (a, policy): Promise<RateLimitResult> => {
      exigir(rateLimiter, moduleId, 'rate limiting');
      return rateLimiter!.consume(accion(a), policy);
    },
    rateLimitReset: async (a, policy): Promise<boolean> => {
      exigir(rateLimiter, moduleId, 'rate limiting');
      return rateLimiter!.reset(accion(a), policy);
    },
  };
}

/** Vista de errores del módulo: reporta con su identificación al gestor del bot. */
export function vistaErrores(errors: ModuleErrorsView | undefined, moduleId: string): ModuleErrorsView {
  return {
    report: (error: unknown, detail?: { commandName?: string; taskId?: string }): void => {
      if (errors === undefined) {
        throw new ModuleDependencyError(
          `El módulo '${moduleId}' intentó reportar un error pero el bot no configuró gestión de errores.`,
        );
      }
      errors.report(error, { moduleId, ...(detail ?? {}) });
    },
  };
}

function exigir<T>(capacidad: T | undefined, moduleId: string, nombre: string): capacidad is T {
  if (capacidad === undefined) {
    throw new ModuleDependencyError(
      `El módulo '${moduleId}' intentó usar '${nombre}' pero el bot no lo configuró.`,
    );
  }
  return true;
}
