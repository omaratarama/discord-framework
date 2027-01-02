import type { FieldSpec, Presence } from './types';

/** Problema de validación de un campo concreto. */
export interface FieldIssue {
  readonly field: string;
  readonly message: string;
}

/** Resultado de validar un objeto contra un esquema. */
export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly FieldIssue[] };

/** Error de configuración: lista los problemas concretos sin revelar secretos. */
export class ConfigValidationError extends Error {
  readonly issues: readonly FieldIssue[];
  readonly context: string | undefined;

  constructor(issues: readonly FieldIssue[], context?: string) {
    super(format(issues, context));
    this.name = 'ConfigValidationError';
    this.issues = issues;
    this.context = context;
  }
}

function format(issues: readonly FieldIssue[], context?: string): string {
  const header = context ? `Error de configuración en ${context}:` : 'Error de configuración:';
  const lines = issues.map((issue) => `  - ${issue.message}`);
  return [header, ...lines].join('\n');
}

/** Describe el valor recibido en mensajes de error, enmascarándolo si el campo es secreto. */
export function describeReceived(field: FieldSpec<unknown, Presence>, raw: string): string {
  return field.secret ? '(valor oculto por ser secreto)' : `"${raw}"`;
}
