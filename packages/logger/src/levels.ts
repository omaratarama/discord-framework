/** Niveles de registro soportados, de menor a mayor severidad. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

/** Índice de severidad de un nivel. */
export function levelSeverity(level: LogLevel): number {
  return LOG_LEVELS.indexOf(level);
}
