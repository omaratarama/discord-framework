import type { Logger } from '@framework/logger';
import { classifyError, describeError, type ErrorCategory, type ErrorContext, type ErrorReport } from '@framework/shared';
import type { ModuleErrorsView } from '@framework/modules';

/** Manejador de errores del bot: recibe el informe clasificado completo. */
export type BotErrorHandler = (report: ErrorReport) => void | Promise<void>;

export interface ErrorManagerOptions {
  readonly logger: Logger;
  readonly handlers?: readonly BotErrorHandler[];
}

/**
 * Gestión centralizada de errores del bot: clasifica (categoría, severidad,
 * recuperabilidad), registra de forma estructurada sin perder el error
 * original y reparte a los hooks configurados. Los hooks nunca rompen el
 * flujo: un hook que falla queda registrado, el resto sigue ejecutándose.
 */
export class ErrorManager {
  constructor(private readonly options: ErrorManagerOptions) {}

  /** Clasifica, registra y reparte un error con su contexto de ejecución. */
  report(
    error: unknown,
    context: (ErrorContext & { readonly category?: ErrorCategory }) & { readonly moduleId?: string; readonly commandName?: string; readonly taskId?: string } = {},
  ): void {
    const { category, ...resto } = context;
    const clasificacion = classifyError(error, category !== undefined ? { category } : undefined);
    const informe: ErrorReport = {
      ...clasificacion,
      error,
      context: { ...resto, phase: resto.phase ?? 'runtime' },
      occurredAt: new Date().toISOString(),
    };
    this.registrar(informe);
    this.repartir(informe);
  }

  /** Vista para módulos: reporta con la identificación del módulo. */
  vistaModulos(): ModuleErrorsView {
    return {
      report: (error: unknown, detail?: { commandName?: string; taskId?: string }): void => {
        this.report(error, detail ?? {});
      },
    };
  }

  private registrar(informe: ErrorReport): void {
    const datos = {
      error: describeError(informe.error),
      clasificacion: {
        category: informe.category,
        severity: informe.severity,
        recoverable: informe.recoverable,
      },
      contexto: {
        ...(informe.context.botId !== undefined ? { botId: informe.context.botId } : {}),
        ...(informe.context.moduleId !== undefined ? { moduleId: informe.context.moduleId } : {}),
        ...(informe.context.commandName !== undefined ? { commandName: informe.context.commandName } : {}),
        ...(informe.context.taskId !== undefined ? { taskId: informe.context.taskId } : {}),
        ...(informe.context.eventId !== undefined ? { eventId: informe.context.eventId } : {}),
      },
    };
    const mensaje = `Error de categoría '${informe.category}' (${informe.severity})${
      informe.context.commandName !== undefined ? ` en comando '${informe.context.commandName}'` : ''
    }${informe.context.moduleId !== undefined ? ` del módulo '${informe.context.moduleId}'` : ''}${
      informe.context.taskId !== undefined ? ` en tarea '${informe.context.taskId}'` : ''
    }.`;
    if (informe.severity === 'fatal') {
      this.options.logger.error(`FATAL: ${mensaje}`, datos);
    } else if (informe.severity === 'warn' || informe.severity === 'info' || informe.severity === 'debug') {
      this.options.logger.warn(mensaje, datos);
    } else {
      this.options.logger.error(mensaje, datos);
    }
  }

  private repartir(informe: ErrorReport): void {
    for (const handler of this.options.handlers ?? []) {
      try {
        handler(informe);
      } catch (errorInterno) {
        this.options.logger.error('Un manejador de errores del bot falló al procesar un informe.', {
          error: describeError(errorInterno),
        });
      }
    }
  }
}

/** Crea el gestor de errores centralizado del bot. */
export function createErrorManager(options: ErrorManagerOptions): ErrorManager {
  return new ErrorManager(options);
}
