/** Problema de validación de datos, identificado por la ruta del campo. */
export interface DataIssue {
  /** Ruta del valor (p. ej. 'usuario.direcciones[0].ciudad'); vacía para la raíz. */
  readonly path: string;
  readonly message: string;
}

/** Resultado de validar un dato contra un esquema. */
export type DataValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly DataIssue[] };

/** Validador de datos: valida entradas no confiables y produce el valor tipado. */
export interface Validator<T> {
  validate(input: unknown): DataValidationResult<T>;
}

/** Opciones comunes de los validadores de datos. */
export interface DataFieldOptions {
  /** El valor ausente (undefined) se acepta y produce undefined. */
  readonly optional?: boolean;
  /** Mensaje personalizado para el error de tipo; las restricciones usan las suyas. */
  readonly message?: string;
}

/** Une una ruta hija a la ruta actual con la notación de punto o de índice. */
export function unirRuta(base: string, parte: string | number): string {
  if (base === '') {
    return typeof parte === 'number' ? `[${parte}]` : parte;
  }
  return typeof parte === 'number' ? `${base}[${parte}]` : `${base}.${parte}`;
}

/** Construye un resultado fallido con un único problema. */
export function fallo<T>(path: string, message: string): DataValidationResult<T> {
  return { ok: false, issues: [{ path, message }] };
}

/** Construye un resultado válido. */
export function exito<T>(value: T): DataValidationResult<T> {
  return { ok: true, value };
}
