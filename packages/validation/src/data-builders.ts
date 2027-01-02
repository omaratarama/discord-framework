import {
  DataFieldOptions,
  DataValidationResult,
  Validator,
  exito,
  fallo,
} from './data-types';

type InferOptional<T, O extends DataFieldOptions> = O extends { optional: true } ? T | undefined : T;

export interface StringDataOptions extends DataFieldOptions {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: RegExp;
  /** Transformación segura: recorta espacios antes de validar la longitud. */
  readonly trim?: boolean;
  readonly lowercase?: boolean;
}

/** Validador de cadenas con límites, patrón y transformaciones seguras. */
export function string<O extends StringDataOptions>(options?: O): Validator<InferOptional<string, O>> {
  return {
    validate(input: unknown): DataValidationResult<InferOptional<string, O>> {
      if (input === undefined) {
        if (options?.optional === true) {
          return exito(undefined as unknown as InferOptional<string, O>);
        }
        return fallo('', options?.message ?? 'Se requiere un valor de texto.');
      }
      if (typeof input !== 'string') {
        return fallo('', options?.message ?? 'Se esperaba un valor de texto.');
      }
      let valor = options?.trim === true ? input.trim() : input;
      if (options?.lowercase === true) {
        valor = valor.toLowerCase();
      }
      if (options?.minLength !== undefined && valor.length < options.minLength) {
        return fallo('', `Debe tener al menos ${options.minLength} caracteres (tiene ${valor.length}).`);
      }
      if (options?.maxLength !== undefined && valor.length > options.maxLength) {
        return fallo('', `No debe superar ${options.maxLength} caracteres (tiene ${valor.length}).`);
      }
      if (options?.pattern !== undefined && !options.pattern.test(valor)) {
        return fallo('', `No cumple el formato requerido.`);
      }
      return exito(valor as InferOptional<string, O>);
    },
  };
}

export interface NumberDataOptions extends DataFieldOptions {
  readonly min?: number;
  readonly max?: number;
  /** Exige valor entero. */
  readonly int?: boolean;
  /** Transformación segura: acepta cadenas numéricas y las convierte. */
  readonly coerce?: boolean;
}

/** Validador numérico con rangos; con coerce acepta cadenas numéricas. */
export function number<O extends NumberDataOptions>(options?: O): Validator<InferOptional<number, O>> {
  return {
    validate(input: unknown): DataValidationResult<InferOptional<number, O>> {
      if (input === undefined) {
        if (options?.optional === true) {
          return exito(undefined as unknown as InferOptional<number, O>);
        }
        return fallo('', options?.message ?? 'Se requiere un valor numérico.');
      }
      let valor: number | undefined = typeof input === 'number' ? input : undefined;
      if (valor === undefined && options?.coerce === true && typeof input === 'string' && input.trim() !== '') {
        const parseado = Number(input);
        valor = Number.isNaN(parseado) ? undefined : parseado;
      }
      if (valor === undefined || Number.isNaN(valor)) {
        return fallo('', options?.message ?? 'Se esperaba un valor numérico.');
      }
      if (options?.int === true && !Number.isInteger(valor)) {
        return fallo('', 'Debe ser un número entero.');
      }
      if (options?.min !== undefined && valor < options.min) {
        return fallo('', `Debe ser mayor o igual que ${options.min} (es ${valor}).`);
      }
      if (options?.max !== undefined && valor > options.max) {
        return fallo('', `Debe ser menor o igual que ${options.max} (es ${valor}).`);
      }
      return exito(valor as InferOptional<number, O>);
    },
  };
}

/** Validador booleano estricto (true/false). */
export function boolean<O extends DataFieldOptions>(options?: O): Validator<InferOptional<boolean, O>> {
  return {
    validate(input: unknown): DataValidationResult<InferOptional<boolean, O>> {
      if (input === undefined) {
        if (options?.optional === true) {
          return exito(undefined as unknown as InferOptional<boolean, O>);
        }
        return fallo('', options?.message ?? 'Se requiere un valor booleano.');
      }
      if (typeof input !== 'boolean') {
        return fallo('', options?.message ?? 'Se esperaba un booleano (true o false).');
      }
      return exito(input as InferOptional<boolean, O>);
    },
  };
}

/** Validador de enumeración con inferencia del unión de literales. */
export function enum_<const V extends string, O extends DataFieldOptions>(
  values: readonly V[],
  options?: O,
): Validator<InferOptional<V, O>> {
  return {
    validate(input: unknown): DataValidationResult<InferOptional<V, O>> {
      if (input === undefined) {
        if (options?.optional === true) {
          return exito(undefined as unknown as InferOptional<V, O>);
        }
        return fallo('', options?.message ?? `Se requiere uno de: ${values.join(', ')}.`);
      }
      if (typeof input === 'string' && values.includes(input as V)) {
        return exito(input as InferOptional<V, O>);
      }
      return fallo('', options?.message ?? `Debe ser uno de: ${values.join(', ')}.`);
    },
  };
}

/** Validador con lógica personalizada: la función lanza para invalidar. */
/** Validador con lógica personalizada: la función lanza para invalidar. */
export function custom<T>(parse: (input: unknown) => T, options?: DataFieldOptions): Validator<T> {
  return {
    validate(input: unknown): DataValidationResult<T> {
      if (input === undefined) {
        if (options?.optional === true) {
          return exito(undefined as unknown as T);
        }
        return fallo('', options?.message ?? 'Se requiere un valor.');
      }
      try {
        return exito(parse(input));
      } catch {
        return fallo('', options?.message ?? 'No superó la validación personalizada.');
      }
    },
  };
}

/** Infiere el tipo producido por un validador. */
export type InferValidator<V> = V extends Validator<infer T> ? T : never;
