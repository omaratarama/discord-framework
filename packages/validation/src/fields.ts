import type { FieldKind, FieldSpec, Presence } from './types';

/**
 * Deduce la presencia declarada a partir de las opciones literales recibidas:
 * un campo con valor por defecto siempre está presente; uno opcional puede faltar.
 */
export type InferPresence<O, T> = O extends { default: T }
  ? 'defaulted'
  : O extends { optional: true }
    ? 'optional'
    : 'required';

interface BaseOptions {
  readonly optional?: boolean;
  readonly default?: unknown;
  readonly secret?: boolean;
}

interface SpecExtras {
  readonly allowedValues?: readonly string[];
  readonly min?: number;
  readonly max?: number;
}

/**
 * Construye la representación en tiempo de ejecución de un campo.
 * Los constructores públicos realizan una única aserción de tipos porque el
 * marcador `_output` de FieldSpec es fantasma (solo existe a nivel de tipos).
 */
function makeSpec(kind: FieldKind, options: BaseOptions, extras: SpecExtras): FieldSpec<unknown, Presence> {
  const hasDefault = options.default !== undefined;
  const spec: FieldSpec<unknown, Presence> = {
    kind,
    presence: hasDefault ? 'defaulted' : options.optional === true ? 'optional' : 'required',
    secret: options.secret === true,
    ...(hasDefault ? { defaultValue: options.default } : {}),
    ...(extras.allowedValues !== undefined ? { allowedValues: extras.allowedValues } : {}),
    ...(extras.min !== undefined ? { min: extras.min } : {}),
    ...(extras.max !== undefined ? { max: extras.max } : {}),
  };
  return spec;
}

export interface StringFieldOptions {
  readonly optional?: boolean;
  readonly default?: string;
  readonly secret?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
}

/** Campo de texto. */
export function string<O extends StringFieldOptions>(options?: O): FieldSpec<string, InferPresence<O, string>> {
  return makeSpec('string', options ?? {}, { min: options?.minLength, max: options?.maxLength }) as FieldSpec<
    string,
    InferPresence<O, string>
  >;
}

export interface UrlFieldOptions {
  readonly optional?: boolean;
  readonly default?: string;
  readonly secret?: boolean;
}

/** Campo de URL (cualquier esquema válido, p. ej. postgresql:// o redis://). */
export function url<O extends UrlFieldOptions>(options?: O): FieldSpec<string, InferPresence<O, string>> {
  return makeSpec('url', options ?? {}, {}) as FieldSpec<string, InferPresence<O, string>>;
}

export interface NumberFieldOptions {
  readonly optional?: boolean;
  readonly default?: number;
  readonly secret?: boolean;
  readonly min?: number;
  readonly max?: number;
}

/** Campo numérico entero. */
export function number<O extends NumberFieldOptions>(options?: O): FieldSpec<number, InferPresence<O, number>> {
  return makeSpec('number', options ?? {}, { min: options?.min, max: options?.max }) as FieldSpec<
    number,
    InferPresence<O, number>
  >;
}

export interface BooleanFieldOptions {
  readonly optional?: boolean;
  readonly default?: boolean;
  readonly secret?: boolean;
}

/** Campo booleano: acepta true/false y 1/0. */
export function boolean<O extends BooleanFieldOptions>(options?: O): FieldSpec<boolean, InferPresence<O, boolean>> {
  return makeSpec('boolean', options ?? {}, {}) as FieldSpec<boolean, InferPresence<O, boolean>>;
}

export interface EnumFieldOptions<V extends string = string> {
  readonly optional?: boolean;
  readonly default?: V;
}

/** Campo restringido a una lista de valores. */
export function oneOf<const V extends string, O extends EnumFieldOptions<V>>(
  values: readonly V[],
  options?: O,
): FieldSpec<V, InferPresence<O, V>> {
  return makeSpec('enum', options ?? {}, { allowedValues: values }) as FieldSpec<V, InferPresence<O, V>>;
}

export type SecretFieldOptions = StringFieldOptions;

/** Campo de texto marcado como secreto: sus valores nunca aparecen en mensajes de error. */
export function secret<O extends StringFieldOptions>(options?: O): FieldSpec<string, InferPresence<O, string>> {
  return makeSpec('string', { ...options, secret: true }, {
    min: options?.minLength,
    max: options?.maxLength,
  }) as FieldSpec<string, InferPresence<O, string>>;
}
