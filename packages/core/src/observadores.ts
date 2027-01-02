import type { MetricsRegistry } from '@framework/metrics';
import type { DispatchObservation } from '@framework/commands';
import type { InteractionObservation } from '@framework/interactions';
import type { EventObservation } from '@framework/events';
import type { TaskErrorInfo, TaskExecutionInfo } from '@framework/scheduler';
import type { ErrorManager } from './error-manager';

/** Observadores transversales del bot (métricas + gestión de errores). */
export interface ObservadoresBot {
  readonly onCommandDispatch: (observacion: DispatchObservation) => void;
  readonly onInteractionDispatch: (observacion: InteractionObservation) => void;
  readonly onEvent: (observacion: EventObservation) => void;
  readonly onTaskResult: (info: TaskExecutionInfo) => void;
  readonly onTaskError: (info: TaskErrorInfo) => void;
}

export interface ObservadoresOptions {
  readonly metrics: MetricsRegistry;
  readonly errorManager: ErrorManager;
  readonly botId: string;
}

/**
 * Construye los observadores que alimentan las métricas y la gestión
 * centralizada de errores desde comandos, interacciones, eventos y tareas.
 * Las etiquetas son acotadas por construcción (comandos, tipos, resultados:
 * nunca ids de usuarios individuales).
 */
export function crearObservadores(options: ObservadoresOptions): ObservadoresBot {
  const { metrics, errorManager, botId } = options;
  const context = { botId };
  return {
    onCommandDispatch: (observacion): void => {
      metrics
        .counter('commands.executed', { command: observacion.commandName, outcome: observacion.result })
        .increment();
      if (observacion.result === 'limited') {
        metrics
          .counter('limits.rejections', { kind: observacion.limitedBy ?? 'cooldown', source: 'command' })
          .increment();
      }
      if (observacion.result === 'executed' || observacion.result === 'error') {
        metrics.duration('commands.duration', { command: observacion.commandName }).observe(observacion.durationMs);
      }
      if (observacion.error !== undefined) {
        errorManager.report(observacion.error, { ...context, commandName: observacion.commandName, category: 'command' });
      }
    },
    onInteractionDispatch: (observacion): void => {
      metrics
        .counter('interactions.processed', { kind: observacion.kind, outcome: observacion.result })
        .increment();
      if (observacion.result === 'limited') {
        metrics
          .counter('limits.rejections', { kind: observacion.limitedBy ?? 'cooldown', source: observacion.kind })
          .increment();
      }
      if (observacion.result === 'handled' || observacion.result === 'error') {
        metrics.duration('interactions.duration', { kind: observacion.kind }).observe(observacion.durationMs);
      }
      if (observacion.error !== undefined) {
        errorManager.report(observacion.error, { ...context, interactionId: observacion.customId, category: 'interaction' });
      }
    },
    onEvent: (observacion): void => {
      metrics
        .counter('events.processed', { event: observacion.name, outcome: observacion.result })
        .increment();
      metrics.duration('events.duration', { event: observacion.name }).observe(observacion.durationMs);
      if (observacion.error !== undefined) {
        errorManager.report(observacion.error, { ...context, eventId: observacion.id, category: 'event' });
      }
    },
    onTaskResult: (info): void => {
      metrics.counter('tasks.executed', { task: info.taskId, outcome: info.outcome }).increment();
      metrics.duration('tasks.duration', { task: info.taskId }).observe(info.durationMs);
    },
    onTaskError: (info): void => {
      errorManager.report(info.error, { ...context, taskId: info.taskId, category: 'scheduler' });
    },
  };
}
