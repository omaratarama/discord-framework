import { ConfigValidationError, describeReceived, type FieldIssue, type ValidationResult } from './errors';
import type { FieldSpec, InferOutput, ObjectFields, Presence } from './types';

/** Esquema de objeto plano: campos declarados mediante constructores tipados. */
export interface ObjectSchema<S extends ObjectFields = ObjectFields> {
  readonly fields: S;
}

/** Construye un esquema de objeto a partir de sus campos. */
export function object<S extends ObjectFields>(fields: S): ObjectSchema<S> {
  return { fields };
}

/** Valida un origen de variables (p. ej. `process.env`) contra un esquema. */
export function validateObject<S extends ObjectFields>(
  schema: ObjectSchema<S>,
  input: Readonly<Record<string, string | undefined>>,
): ValidationResult<InferOutput<S>> {
  const issues: FieldIssue[] = [];
  const value: Record<string, unknown> = {};

  for (const [name, field] of Object.entries(schema.fields)) {
    const rawInput = input[name];
    const raw = rawInput === undefined ? undefined : rawInput.trim();
    // Una cadena vacía se considera valor ausente (habitual en .env con VAR=).
    if (raw === undefined || raw === '') {
      if (field.defaultValue !== undefined) {
        value[name] = field.defaultValue;
        continue;
      }
      if (field.presence === 'optional') {
        value[name] = undefined;
        continue;
      }
      issues.push({ field: name, message: `Falta el valor requerido para '${name}'.` });
      continue;
    }
    const parsed = parseField(name, field, raw);
    if (parsed.ok) {
      value[name] = parsed.value;
    } else {
      issues.push({ field: name, message: parsed.message });
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: value as InferOutput<S> };
}

/** Valida y devuelve el objeto tipado, o lanza `ConfigValidationError`. */
export function validateOrThrow<S extends ObjectFields>(
  schema: ObjectSchema<S>,
  input: Readonly<Record<string, string | undefined>>,
  context?: string,
): InferOutput<S> {
  const result = validateObject(schema, input);
  if (!result.ok) {
    throw new ConfigValidationError(result.issues, context);
  }
  return result.value;
}

type ParsedField = { ok: true; value: unknown } | { ok: false; message: string };

function parseField(name: string, field: FieldSpec<unknown, Presence>, raw: string): ParsedField {
  switch (field.kind) {
    case 'string': {
      if (field.min !== undefined && raw.length < field.min) {
        return invalid(`'${name}' debe tener al menos ${field.min} caracteres (se recibió ${describeReceived(field, raw)}).`);
      }
      if (field.max !== undefined && raw.length > field.max) {
        return invalid(`'${name}' no debe superar ${field.max} caracteres (se recibió ${describeReceived(field, raw)}).`);
      }
      return { ok: true, value: raw };
    }
    case 'url': {
      try {
        new URL(raw);
        return { ok: true, value: raw };
      } catch {
        return invalid(`'${name}' debe ser una URL válida (se recibió ${describeReceived(field, raw)}).`);
      }
    }
    case 'number': {
      if (!/^[+-]?\d+$/.test(raw)) {
        return invalid(`'${name}' debe ser un número entero (se recibió ${describeReceived(field, raw)}).`);
      }
      const parsed = Number(raw);
      if (field.min !== undefined && parsed < field.min) {
        return invalid(`'${name}' debe ser un número mayor o igual que ${field.min} (se recibió ${describeReceived(field, raw)}).`);
      }
      if (field.max !== undefined && parsed > field.max) {
        return invalid(`'${name}' debe ser un número menor o igual que ${field.max} (se recibió ${describeReceived(field, raw)}).`);
      }
      return { ok: true, value: parsed };
    }
    case 'boolean': {
      const normalized = raw.toLowerCase();
      if (normalized === 'true' || normalized === '1') {
        return { ok: true, value: true };
      }
      if (normalized === 'false' || normalized === '0') {
        return { ok: true, value: false };
      }
      return invalid(`'${name}' debe ser true o false (se recibió ${describeReceived(field, raw)}).`);
    }
    case 'enum': {
      if (field.allowedValues?.includes(raw)) {
        return { ok: true, value: raw };
      }
      const list = field.allowedValues?.join(', ') ?? '';
      return invalid(`'${name}' debe ser uno de: ${list} (se recibió ${describeReceived(field, raw)}).`);
    }
  }
}

function invalid(message: string): { ok: false; message: string } {
  return { ok: false, message };
}
