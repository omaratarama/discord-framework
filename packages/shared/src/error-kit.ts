import { errorMessage } from './errors';

/** Categoría del subsistema donde se originó o detectó el error. */
export type ErrorCategory =
  | 'command'
  | 'event'
  | 'interaction'
  | 'module'
  | 'database'
  | 'cache'
  | 'scheduler'
  | 'middleware'
  | 'infrastructure'
  | 'unknown';

/** Severidad del error, alineada con los niveles de registro. */
export type ErrorSeverity = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

/** Contexto de ejecución en el que se detectó el error. */
export interface ErrorContext {
  readonly botId?: string;
  readonly moduleId?: string;
  readonly commandName?: string;
  readonly interactionId?: string;
  readonly eventId?: string;
  readonly taskId?: string;
  readonly phase?: 'startup' | 'runtime';
  readonly detail?: string;
}

/** Clasificación resultante de un error para registro y hooks. */
export interface ErrorClassification {
  readonly category: ErrorCategory;
  readonly severity: ErrorSeverity;
  /** La operación que falló es aislada: el proceso puede continuar. */
  readonly recoverable: boolean;
}

/** Error ya clasificado con su contexto, entregado a los hooks del bot. */
export interface ErrorReport extends ErrorClassification {
  readonly error: unknown;
  readonly context: ErrorContext;
  readonly occurredAt: string;
}

const CATEGORIAS_POR_NOMBRE: ReadonlyArray<[RegExp, ErrorCategory]> = [
  [/command/i, 'command'],
  [/interaction|responder/i, 'interaction'],
  [/^event|listener/i, 'event'],
  [/module|^service/i, 'module'],
  [/prisma|database|postgres|sql/i, 'database'],
  [/redis|cache/i, 'cache'],
  [/scheduler|cron|^task/i, 'scheduler'],
  [/middleware/i, 'middleware'],
];

function categoriaDeNombre(nombre: string): ErrorCategory {
  for (const [patron, categoria] of CATEGORIAS_POR_NOMBRE) {
    if (patron.test(nombre)) {
      return categoria;
    }
  }
  if (/^(TypeError|RangeError|SyntaxError|URIError|ReferenceError)$/.test(nombre)) {
    return 'infrastructure';
  }
  return 'unknown';
}

const RECUPERABLES = new Set<ErrorCategory>([
  'command',
  'event',
  'interaction',
  'module',
  'cache',
  'scheduler',
  'middleware',
]);

/**
 * Clasifica un error por categoría, severidad y recuperabilidad. Los errores
 * por acción (comando, listener, handler, tarea) son aislados por diseño del
 * framework: se marcan recuperables salvo en la fase de arranque, donde un
 * fallo impide que el bot quede operativo.
 */
export function classifyError(
  error: unknown,
  hints?: { readonly category?: ErrorCategory; readonly phase?: 'startup' | 'runtime' },
): ErrorClassification {
  const nombre = error instanceof Error ? error.name : typeof error;
  const category = hints?.category ?? categoriaDeNombre(nombre);
  const phase = hints?.phase ?? 'runtime';
  const recoverable = phase === 'runtime' ? RECUPERABLES.has(category) : false;
  const severity: ErrorSeverity = phase === 'startup' ? 'fatal' : 'error';
  return { category, severity, recoverable };
}

/** Serializa un error (con su cadena de causas) para registro estructurado. */
export function describeError(error: unknown, profundidad = 3): Record<string, unknown> {
  const base: Record<string, unknown> = {
    name: error instanceof Error ? error.name : typeof error,
    message: errorMessage(error),
  };
  if (error instanceof Error) {
    if (error.stack !== undefined) {
      base.stack = error.stack.split('\n').slice(0, 4).join('\n');
    }
    const causa = (error as { cause?: unknown }).cause;
    if (causa !== undefined && profundidad > 1) {
      base.cause = describeError(causa, profundidad - 1);
    }
  }
  return base;
}
