import { describe, expect, it } from 'vitest';
import {
  boolean,
  number,
  object,
  oneOf,
  secret,
  string,
  url,
  validateObject,
  validateOrThrow,
  ConfigValidationError,
} from '@framework/validation';

const schema = object({
  NOMBRE: string(),
  APELLIDO: string({ optional: true }),
  ALIAS: string({ default: 'invitado' }),
  PUERTO: number({ min: 1, max: 65535 }),
  ACTIVO: boolean({ default: true }),
  ROL: oneOf(['admin', 'usuario']),
  WEB: url({ optional: true }),
  TOKEN: secret({ optional: true, minLength: 10 }),
});

describe('validación de esquemas', () => {
  it('aplica valores por defecto y acepta opcionales', () => {
    const result = validateObject(schema, { NOMBRE: 'ana', PUERTO: '443', ROL: 'admin' });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.NOMBRE).toBe('ana');
    expect(result.value.APELLIDO).toBeUndefined();
    expect(result.value.ALIAS).toBe('invitado');
    expect(result.value.PUERTO).toBe(443);
    expect(result.value.ACTIVO).toBe(true);
    // Verificación de tipos en tiempo de compilación:
    const puerto: number = result.value.PUERTO;
    const apellido: string | undefined = result.value.APELLIDO;
    const rol: 'admin' | 'usuario' = result.value.ROL;
    expect(puerto).toBe(443);
    expect(apellido).toBeUndefined();
    expect(rol).toBe('admin');
  });

  it('reporta los campos requeridos que faltan', () => {
    const result = validateObject(schema, {});
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    const fields = result.issues.map((issue) => issue.field);
    expect(fields).toContain('NOMBRE');
    expect(fields).toContain('PUERTO');
    expect(fields).toContain('ROL');
    expect(result.issues.some((issue) => issue.message.includes('NOMBRE'))).toBe(true);
  });

  it('reporta valores inválidos sin revelar secretos', () => {
    const result = validateObject(schema, {
      NOMBRE: 'ana',
      PUERTO: 'novecientos',
      ROL: 'jefe',
      WEB: 'no-es-url',
      TOKEN: 'corto',
    });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    const messages = result.issues.map((issue) => issue.message).join('\n');
    expect(messages).toContain('PUERTO');
    expect(messages).toContain('ROL');
    expect(messages).toContain('WEB');
    // Los campos NO secretos muestran el valor recibido para facilitar el diagnóstico...
    expect(messages).toContain('novecientos');
    // ...mientras que los secretos se enmascaran por completo.
    expect(messages).toContain('valor oculto por ser secreto');
    expect(messages).not.toContain('corto');
  });

  it('acepta booleanos y límites numéricos válidos', () => {
    const result = validateObject(schema, {
      NOMBRE: 'ana',
      PUERTO: '80',
      ROL: 'usuario',
      ACTIVO: 'false',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.ACTIVO).toBe(false);
  });

  it('rechaza números fuera de rango', () => {
    const result = validateObject(schema, { NOMBRE: 'ana', PUERTO: '99999', ROL: 'admin' });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.issues.some((issue) => issue.field === 'PUERTO')).toBe(true);
  });

  it('trata cadenas vacías como valor ausente', () => {
    const result = validateObject(schema, { NOMBRE: '   ', PUERTO: '80', ROL: 'admin' });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.issues.some((issue) => issue.field === 'NOMBRE')).toBe(true);
  });

  it('validateOrThrow lanza ConfigValidationError con contexto y detalles', () => {
    expect(() => validateOrThrow(schema, {}, "bot 'prueba'")).toThrow(ConfigValidationError);
    try {
      validateOrThrow(schema, {}, "bot 'prueba'");
    } catch (error) {
      const validation = error as ConfigValidationError;
      expect(validation.issues.length).toBeGreaterThan(0);
      expect(validation.context).toBe("bot 'prueba'");
      expect(validation.message).toContain("bot 'prueba'");
      expect(validation.message).toContain('NOMBRE');
    }
  });
});
