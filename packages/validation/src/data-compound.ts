import type { DataFieldOptions, DataIssue, DataValidationResult, Validator } from './data-types';
import { exito, fallo, unirRuta } from './data-types';
import type { InferValidator } from './data-builders';

export interface ArrayDataOptions extends DataFieldOptions {
  readonly minLength?: number;
  readonly maxLength?: number;
}

/** Validador de arrays: valida cada elemento con el validador indicado. */
export function array<T, O extends ArrayDataOptions>(
  item: Validator<T>,
  options?: O,
): Validator<InferValidatorOpcional<T[], O>> {
  return {
    validate(input: unknown): DataValidationResult<InferValidatorOpcional<T[], O>> {
      if (input === undefined) {
        if (options?.optional === true) {
          return exito(undefined as unknown as InferValidatorOpcional<T[], O>);
        }
        return fallo('', options?.message ?? 'Se requiere una lista.');
      }
      if (!Array.isArray(input)) {
        return fallo('', options?.message ?? 'Se esperaba una lista.');
      }
      if (options?.minLength !== undefined && input.length < options.minLength) {
        return fallo('', `Debe contener al menos ${options.minLength} elementos (tiene ${input.length}).`);
      }
      if (options?.maxLength !== undefined && input.length > options.maxLength) {
        return fallo('', `No debe superar ${options.maxLength} elementos (tiene ${input.length}).`);
      }
      const salida: T[] = [];
      const issues: import('./data-types').DataIssue[] = [];
      for (let indice = 0; indice < input.length; indice += 1) {
        const elemento = input[indice];
        const resultado = item.validate(elemento);
        if (resultado.ok) {
          salida.push(resultado.value);
        } else {
          for (const issue of resultado.issues) {
            issues.push({
              path: unirHijo(unirRuta('', indice), issue.path),
              message: issue.message,
            });
          }
        }
      }
      if (issues.length > 0) {
        return { ok: false, issues };
      }
      return exito(salida as InferValidatorOpcional<T[], O>);
    },
  };
}

type InferValidatorOpcional<T, O extends DataFieldOptions> = O extends { optional: true } ? T | undefined : T;

/** Compone la ruta de un problema hijo bajo una base (índices sin punto). */
function unirHijo(base: string, hijo: string): string {
  if (hijo === '') {
    return base;
  }
  return hijo.startsWith('[') ? `${base}${hijo}` : `${base}.${hijo}`;
}

/** Campos de un objeto de datos: validadores por propiedad. */
export type DataFields = Readonly<Record<string, Validator<unknown>>>;

/** Infiere la forma de salida de los campos de un objeto. */
export type InferObject<S extends DataFields> = {
  [K in keyof S]: InferValidator<S[K]>;
};

/** Validador de objetos anidados: valida cada campo con rutas compuestas y agrega todos los errores. */
export function object<S extends DataFields>(fields: S): Validator<InferObject<S>> {
  return {
    validate(input: unknown): DataValidationResult<InferObject<S>> {
      if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input)) {
        return fallo('', 'Se esperaba un objeto.');
      }
      const registro = input as Record<string, unknown>;
      const salida: Record<string, unknown> = {};
      const issues: DataIssue[] = [];
      for (const [clave, validador] of Object.entries(fields)) {
        const resultado = validador.validate(registro[clave]);
        if (resultado.ok) {
          salida[clave] = resultado.value;
        } else {
          for (const issue of resultado.issues) {
            issues.push({
              path: unirHijo(unirRuta('', clave), issue.path),
              message: issue.message,
            });
          }
        }
      }
      if (issues.length > 0) {
        return { ok: false, issues };
      }
      return exito(salida as InferObject<S>);
    },
  };
}
