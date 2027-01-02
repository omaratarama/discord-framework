import { describe, expect, it } from 'vitest';
import { defineModule, ModuleDependencyError, resolveModules } from '@framework/modules';

const mod = (id: string, dependencies: readonly { id: string; version?: string; optional?: boolean }[] = []) =>
  defineModule({ id, version: '1.0.0', dependencies });

describe('resolveModules', () => {
  it('ordena por dependencias: proveedor antes que consumidor', () => {
    const orden = resolveModules([
      { module: mod('consumidor', [{ id: 'base' }]) },
      { module: mod('base') },
    ]);
    expect(orden.map((entrada) => entrada.module.id)).toEqual(['base', 'consumidor']);
  });

  it('ordena cadenas transitivas', () => {
    const orden = resolveModules([
      { module: mod('c', [{ id: 'b' }]) },
      { module: mod('a') },
      { module: mod('b', [{ id: 'a' }]) },
    ]);
    expect(orden.map((entrada) => entrada.module.id)).toEqual(['a', 'b', 'c']);
  });

  it('las dependencias opcionales ausentes se omiten sin error', () => {
    const orden = resolveModules([
      { module: mod('consumidor', [{ id: 'opcional', optional: true }]) },
    ]);
    expect(orden).toHaveLength(1);
  });

  it('las dependencias obligatorias ausentes producen diagnóstico claro', () => {
    expect(() => resolveModules([{ module: mod('a', [{ id: 'fantasma' }]) }])).toThrow(ModuleDependencyError);
    expect(() => resolveModules([{ module: mod('a', [{ id: 'fantasma' }]) }])).toThrow('fantasma');
  });

  it('detecta dependencias circulares con la ruta del ciclo', () => {
    expect(() =>
      resolveModules([
        { module: mod('a', [{ id: 'b' }]) },
        { module: mod('b', [{ id: 'c' }]) },
        { module: mod('c', [{ id: 'a' }]) },
      ]),
    ).toThrow('a -> b -> c -> a');
  });

  it('detecta versiones incompatibles con detalle del rango', () => {
    const nuevo = defineModule({ id: 'proveedor', version: '2.0.0' });
    expect(() =>
      resolveModules([
        { module: nuevo },
        { module: mod('consumidor', [{ id: 'proveedor', version: '^1.0.0' }]) },
      ]),
    ).toThrow("rango '^1.0.0'");
  });

  it('versiones compatibles dentro del rango pasan', () => {
    const proveedor = defineModule({ id: 'proveedor', version: '1.4.2' });
    const orden = resolveModules([
      { module: proveedor },
      { module: mod('consumidor', [{ id: 'proveedor', version: '^1.0.0' }]) },
    ]);
    expect(orden).toHaveLength(2);
  });

  it('los módulos desactivados no participan (ni cuentan como proveedores)', () => {
    expect(() =>
      resolveModules([
        { module: mod('desactivado'), enabled: false },
        { module: mod('consumidor', [{ id: 'desactivado' }]) },
      ]),
    ).toThrow('no está activado');
    const orden = resolveModules([{ module: mod('solo'), enabled: false }]);
    expect(orden).toHaveLength(0);
  });
});
