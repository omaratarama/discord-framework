import { levelSeverity, type LogLevel } from './levels';
import { errorToLogData, maskSecrets } from './redact';

/** Destino de las líneas de registro. */
export type LogSink = (line: string) => void;

/** Formato de salida de las líneas. */
export type LogFormat = 'pretty' | 'json';

export interface LoggerConfig {
  readonly level?: LogLevel;
  readonly format?: LogFormat;
  readonly scope?: string;
  readonly sink?: LogSink;
  /** Contexto estructurado incluido en cada línea de este logger. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Desactiva el enmascarado de secretos (por defecto activo). */
  readonly redaction?: false;
}

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  /** Crea un registro hijo con un ámbito anidado ('padre:hijo'). */
  child(scope: string): Logger;
  /** Crea un registro hijo con contexto estructurado adicional (se fusiona). */
  withContext(context: Readonly<Record<string, unknown>>): Logger;
  readonly level: LogLevel;
  readonly scope: string | undefined;
  readonly context: Readonly<Record<string, unknown>> | undefined;
}

const stderrSink: LogSink = (line) => {
  process.stderr.write(`${line}\n`);
};
const stdoutSink: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

/** Crea un registro con nivel, formato, ámbito y contexto configurables. */
export function createLogger(config: LoggerConfig = {}): Logger {
  const level = config.level ?? 'info';
  const format = config.format ?? 'pretty';
  const customSink = config.sink;
  const enmascararActivo = config.redaction !== false;

  const sinkFor = (emitted: LogLevel): LogSink => {
    if (customSink) {
      return customSink;
    }
    return emitted === 'warn' || emitted === 'error' ? stderrSink : stdoutSink;
  };

  const emit = (
    emitted: LogLevel,
    scope: string | undefined,
    contexto: Readonly<Record<string, unknown>> | undefined,
    message: string,
    data?: Record<string, unknown>,
  ): void => {
    if (levelSeverity(emitted) < levelSeverity(level)) {
      return;
    }
    const safe = (valores: Record<string, unknown> | undefined): Record<string, unknown> | undefined =>
      valores === undefined
        ? undefined
        : enmascararActivo
          ? (maskSecrets(valores) as Record<string, unknown>)
          : valores;
    const datos = safe(data);
    const ctx = safe(contexto as Record<string, unknown> | undefined);
    const errorExtraido = datos !== undefined && datos.error instanceof Error ? { ...datos, error: errorToLogData(datos.error) } : datos;
    const time = new Date().toISOString();
    const line =
      format === 'json'
        ? JSON.stringify({
            time,
            level: emitted,
            ...(scope !== undefined ? { scope } : {}),
            ...(ctx !== undefined && Object.keys(ctx).length > 0 ? { ctx } : {}),
            message,
            ...(errorExtraido !== undefined ? { data: errorExtraido } : {}),
          })
        : `${time} ${emitted.toUpperCase().padEnd(5)} ${scope !== undefined ? `[${scope}] ` : ''}${message}${
            errorExtraido !== undefined ? ` ${JSON.stringify(errorExtraido)}` : ''
          }${ctx !== undefined && Object.keys(ctx).length > 0 ? ` ctx=${JSON.stringify(ctx)}` : ''}`;
    sinkFor(emitted)(line);
  };

  const build = (
    scope: string | undefined,
    contexto: Readonly<Record<string, unknown>> | undefined,
  ): Logger => ({
    debug: (message, data) => emit('debug', scope, contexto, message, data),
    info: (message, data) => emit('info', scope, contexto, message, data),
    warn: (message, data) => emit('warn', scope, contexto, message, data),
    error: (message, data) => emit('error', scope, contexto, message, data),
    child: (childScope) => build(scope !== undefined ? `${scope}:${childScope}` : childScope, contexto),
    withContext: (adicional) => build(scope, { ...contexto, ...adicional }),
    get level(): LogLevel {
      return level;
    },
    get scope(): string | undefined {
      return scope;
    },
    get context(): Readonly<Record<string, unknown>> | undefined {
      return contexto;
    },
  });

  return build(config.scope, config.context);
}
