/** Presencia de un campo en el objeto validado. */
export type Presence = 'required' | 'optional' | 'defaulted';

/** Tipos de campo soportados por los esquemas. */
export type FieldKind = 'string' | 'url' | 'number' | 'boolean' | 'enum';

/**
 * Especificación de un campo de esquema.
 * El marcador `_output` es puramente de tipos: nunca se asigna en tiempo de ejecución.
 */
export interface FieldSpec<T, P extends Presence = Presence> {
  readonly kind: FieldKind;
  readonly presence: P;
  readonly secret: boolean;
  readonly defaultValue?: T;
  readonly allowedValues?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  /** Marcador de tipos; no existe en tiempo de ejecución. */
  readonly _output?: T;
}

/** Colección de campos de un esquema de objeto plano. */
export type ObjectFields = Record<string, FieldSpec<unknown, Presence>>;

/** Infiere el tipo de salida de los campos de un esquema. */
export type InferOutput<S extends ObjectFields> = {
  [K in keyof S]: S[K] extends FieldSpec<infer T, infer P>
    ? P extends 'optional'
      ? T | undefined
      : T
    : never;
};
