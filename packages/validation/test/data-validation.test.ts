import { describe, expect, it } from 'vitest';
import { s, type DataValidationResult } from '@framework/validation';

/** Extrae el valor de un resultado que debe ser válido. */
function valor<T>(resultado: DataValidationResult<T>): T {
  if (!resultado.ok) {
    throw new Error(`se esperaba éxito: ${resultado.issues.map((issue) => issue.message).join('; ')}`);
  }
  return resultado.value;
}

/** Mensajes de error de un resultado que debe ser inválido. */
function errores<T>(resultado: DataValidationResult<T>): string[] {
  if (resultado.ok) {
    throw new Error('se esperaba fallo');
  }
  return resultado.issues.map((issue) => issue.message);
}

/** Rutas de los problemas de un resultado inválido. */
function rutas<T>(resultado: DataValidationResult<T>): string[] {
  if (resultado.ok) {
    throw new Error('se esperaba fallo');
  }
  return resultado.issues.map((issue) => issue.path);
}

describe('s.string', () => {
  it('valida tipo, límites y patrón', () => {
    expect(s.string().validate('hola')).toEqual({ ok: true, value: 'hola' });
    expect(s.string({ minLength: 3 }).validate('ab').ok).toBe(false);
    expect(s.string({ maxLength: 2 }).validate('abc').ok).toBe(false);
    expect(s.string({ pattern: /^a+$/ }).validate('bbb').ok).toBe(false);
    expect(errores(s.string({ message: 'texto requerido' }).validate(5))[0]).toBe('texto requerido');
  });

  it('aplica transformaciones seguras (trim, lowercase)', () => {
    expect(valor(s.string({ trim: true, minLength: 2 }).validate('  ab  '))).toBe('ab');
    expect(valor(s.string({ lowercase: true }).validate('HoLa'))).toBe('hola');
    // El trim se aplica antes de validar la longitud.
    expect(s.string({ trim: true, minLength: 3 }).validate('  ab  ').ok).toBe(false);
  });

  it('exige valor presente salvo que sea opcional', () => {
    expect(s.string().validate(undefined).ok).toBe(false);
    expect(s.string({ optional: true }).validate(undefined)).toEqual({ ok: true, value: undefined });
  });
});

describe('s.number y s.boolean', () => {
  it('valida rangos y enteros', () => {
    expect(valor(s.number({ min: 1, max: 10 }).validate(5))).toBe(5);
    expect(s.number({ min: 1 }).validate(0).ok).toBe(false);
    expect(s.number({ max: 10 }).validate(11).ok).toBe(false);
    expect(s.number({ int: true }).validate(1.5).ok).toBe(false);
    expect(s.number().validate('no-numero').ok).toBe(false);
  });

  it('coerce acepta cadenas numéricas (datos externos)', () => {
    expect(valor(s.number({ coerce: true }).validate('42'))).toBe(42);
    expect(s.number({ coerce: true }).validate('nan!').ok).toBe(false);
    expect(s.number().validate('42').ok).toBe(false);
  });

  it('boolean estricto', () => {
    expect(valor(s.boolean().validate(true))).toBe(true);
    expect(s.boolean().validate('true').ok).toBe(false);
  });
});

describe('s.enum y s.custom', () => {
  it('restringe a los literales con inferencia', () => {
    const rol = s.enum(['admin', 'usuario']);
    expect(valor(rol.validate('admin'))).toBe('admin');
    expect(rol.validate('jefe').ok).toBe(false);
    // Verificación de tipos en compilación: el valor es el unión de literales.
    const decidido: 'admin' | 'usuario' | undefined = rol.validate('usuario').ok
      ? valor(rol.validate('usuario'))
      : undefined;
    expect(decidido).toBe('usuario');
  });

  it('custom valida con lógica propia y mensajes configurables', () => {
    const fecha = s.custom<string>(
      (input) => {
        if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) {
          throw new Error('fecha inválida');
        }
        return input;
      },
      { message: 'fecha esperada' },
    );
    expect(valor(fecha.validate('2027-01-02'))).toBe('2027-01-02');
    expect(errores(fecha.validate('02/01/2027'))[0]).toBe('fecha esperada');
  });
});

describe('s.array', () => {
  it('valida elementos y límites con rutas por índice', () => {
    const etiquetas = s.array(s.string({ minLength: 2 }), { maxLength: 2 });
    expect(valor(etiquetas.validate(['ab', 'cd']))).toEqual(['ab', 'cd']);
    expect(rutas(etiquetas.validate(['ab', 'x']))).toEqual(['[1]']);
    expect(s.array(s.string()).validate(['a', 'b', 'c']).ok).toBe(true);
    expect(s.array(s.string(), { maxLength: 2 }).validate(['a', 'b', 'c']).ok).toBe(false);
    expect(s.array(s.string()).validate('no-lista').ok).toBe(false);
  });

  it('agrega los errores de varios elementos', () => {
    const falla = s.array(s.string({ minLength: 2 }));
    expect(rutas(falla.validate(['x', 'ok', 'y']))).toEqual(['[0]', '[2]']);
  });
});

describe('s.object', () => {
  const esquema = s.object({
    nombre: s.string({ minLength: 2 }),
    edad: s.number({ min: 0, max: 130, optional: true }),
    rol: s.enum(['admin', 'usuario']),
    etiquetas: s.array(s.string(), { maxLength: 3 }),
  });

  it('valida casos válidos con inferencia de tipos', () => {
    const resultado = esquema.validate({ nombre: 'Ana', rol: 'admin', etiquetas: ['x', 'y'] });
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) {
      throw new Error('se esperaba éxito');
    }
    const nombre: string = resultado.value.nombre;
    const edad: number | undefined = resultado.value.edad;
    const rol: 'admin' | 'usuario' = resultado.value.rol;
    expect(nombre).toBe('Ana');
    expect(edad).toBeUndefined();
    expect(rol).toBe('admin');
  });

  it('rechaza objetos ausentes, nulos o arrays', () => {
    expect(esquema.validate(undefined).ok).toBe(false);
    expect(esquema.validate(null).ok).toBe(false);
    expect(esquema.validate([1, 2]).ok).toBe(false);
  });

  it('agrega los errores de varios campos con sus rutas', () => {
    const fallido = esquema.validate({ nombre: 'A', rol: 'jefe', etiquetas: ['ok', 42] });
    expect(fallido.ok).toBe(false);
    if (fallido.ok) {
      throw new Error('se esperaba fallo');
    }
    const caminos = rutas(fallido);
    expect(caminos).toContain('nombre');
    expect(caminos).toContain('rol');
    expect(caminos).toContain('etiquetas[1]');
  });

  it('anida objetos en objetos con rutas de varios niveles', () => {
    const direccion = s.object({
      ciudad: s.string(),
      codigo: s.number({ coerce: true }),
    });
    const persona = s.object({ nombre: s.string(), direccion });
    const ok = persona.validate({ nombre: 'Ana', direccion: { ciudad: 'Madrid', codigo: '28001' } });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.direccion.ciudad).toBe('Madrid');
      expect(ok.value.direccion.codigo).toBe(28001);
    }
    const mal = persona.validate({ nombre: 'Ana', direccion: { ciudad: 42, codigo: 1 } });
    expect(rutas(mal)).toEqual(['direccion.ciudad']);
  });

  it('no filtra valores en los mensajes de error', () => {
    const secreto = s.object({ token: s.string() });
    const fallido = secreto.validate({ token: 12345 });
    expect(fallido.ok).toBe(false);
    if (!fallido.ok) {
      expect(fallido.issues[0]?.message).not.toContain('12345');
    }
  });
});
