import { describe, expect, it } from 'vitest';
import { compararVersiones, defineModule, parsearVersion, versionSatisface, ModuleRegistrationError } from '@framework/modules';
import { s } from '@framework/validation';

describe('defineModule: validación estructural', () => {
  it('acepta una definición válida', () => {
    const modulo = defineModule({
      id: 'example-hello',
      version: '1.0.0',
      setup: () => undefined,
    });
    expect(modulo.id).toBe('example-hello');
  });

  it('rechaza ids que no son slugs y versiones malformadas', () => {
    expect(() => defineModule({ id: 'Mal', version: '1.0.0' })).toThrow(ModuleRegistrationError);
    expect(() => defineModule({ id: 'valido', version: '1.0' })).toThrow('x.y.z');
    expect(() => defineModule({ id: 'valido', version: 'v1.0.0' })).toThrow('x.y.z');
  });

  it('rechaza dependencias inválidas y autorreferencias', () => {
    expect(() => defineModule({ id: 'a', version: '1.0.0', dependencies: [{ id: 'Mal' }] })).toThrow('slug');
    expect(() => defineModule({ id: 'a', version: '1.0.0', dependencies: [{ id: 'a' }] })).toThrow('sí mismo');
    expect(() => defineModule({ id: 'a', version: '1.0.0', dependencies: [{ id: 'b', version: ' ' }] })).toThrow('rango vacío');
  });

  it('exige esquema para defaultConfig y funciones en las fases', () => {
    expect(() => defineModule({ id: 'a', version: '1.0.0', defaultConfig: { x: 1 } })).toThrow('configSchema');
    expect(() =>
      defineModule({ id: 'a', version: '1.0.0', setup: 3 as unknown as () => void }),
    ).toThrow('setup');
  });
});

describe('versionSatisface', () => {
  it('rango * acepta cualquier versión', () => {
    expect(versionSatisface('*', '3.2.1')).toBe(true);
    expect(versionSatisface('', '3.2.1')).toBe(true);
  });

  it('exacta, ^ y ~', () => {
    expect(versionSatisface('1.2.3', '1.2.3')).toBe(true);
    expect(versionSatisface('1.2.3', '1.2.4')).toBe(false);
    expect(versionSatisface('^1.2.0', '1.9.0')).toBe(true);
    expect(versionSatisface('^1.2.0', '2.0.0')).toBe(false);
    expect(versionSatisface('^1.2.0', '1.1.0')).toBe(false);
    expect(versionSatisface('~1.2.0', '1.2.9')).toBe(true);
    expect(versionSatisface('~1.2.0', '1.3.0')).toBe(false);
  });

  it('comparadores', () => {
    expect(versionSatisface('>=1.0.0', '1.0.0')).toBe(true);
    expect(versionSatisface('>1.0.0', '1.0.0')).toBe(false);
    expect(versionSatisface('<=1.2.0', '1.2.0')).toBe(true);
    expect(versionSatisface('<1.2.0', '1.1.9')).toBe(true);
    expect(versionSatisface('<1.2.0', '1.2.0')).toBe(false);
  });

  it('parseo y comparación de versiones', () => {
    expect(parsearVersion('1.2')).toEqual([1, 2, 0]);
    expect(compararVersiones('1.2.0', '1.10.0')).toBe(-1);
    expect(compararVersiones('2.0.0', '2.0.0')).toBe(0);
    expect(() => parsearVersion('1.2.3.4')).toThrow();
  });
});

describe('configSchema con la superficie s', () => {
  it('valida la configuración del módulo', () => {
    const modulo = defineModule({
      id: 'configurable',
      version: '1.0.0',
      configSchema: s.object({
        interlocutor: s.string({ minLength: 1 }),
        repeticiones: s.number({ min: 1, max: 5 }),
      }),
    });
    expect(modulo.configSchema).toBeDefined();
  });
});
