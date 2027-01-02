export { boolean, number, oneOf, secret, string, url } from './fields';
export type {
  BooleanFieldOptions,
  EnumFieldOptions,
  InferPresence,
  NumberFieldOptions,
  SecretFieldOptions,
  StringFieldOptions,
  UrlFieldOptions,
} from './fields';
export { object, validateObject, validateOrThrow } from './object';
export type { ObjectSchema } from './object';
export { ConfigValidationError, describeReceived } from './errors';
export type { FieldIssue, ValidationResult } from './errors';
export type { FieldKind, FieldSpec, InferOutput, ObjectFields, Presence } from './types';

// Validación de datos (entradas no confiables) mediante el espacio `s`.
export { s } from './s';
export type { Validator, DataValidationResult, DataIssue, DataFieldOptions } from './data-types';
export { unirRuta } from './data-types';
export type { StringDataOptions, NumberDataOptions, InferValidator } from './data-builders';
export type { ArrayDataOptions, DataFields, InferObject } from './data-compound';
