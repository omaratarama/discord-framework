import { describe, expect, it } from 'vitest';
import { buildCustomId, CustomIdError, parseCustomId } from '@framework/interactions';

describe('buildCustomId', () => {
  it('construye namespace:nombre:versión con versión por defecto v1', () => {
    expect(buildCustomId({ namespace: 'ping', name: 'refrescar' })).toBe('ping:refrescar:v1');
  });

  it('normaliza mayúsculas y espacios', () => {
    expect(buildCustomId({ namespace: ' Ping ', name: 'REFRESCAR' })).toBe('ping:refrescar:v1');
  });

  it('incrusta argumentos posicionales tras la versión', () => {
    expect(buildCustomId({ namespace: 'menu', name: 'elegir', version: 'v2', args: ['a', 'b'] })).toBe(
      'menu:elegir:v2:a:b',
    );
  });

  it('rechaza namespace y nombre que no son slugs', () => {
    // Mayúsculas y espacios se normalizan solo si el resultado es válido;
    // la validación captura lo irrecuperable (espacios y guiones bajos).
    expect(() => buildCustomId({ namespace: 'con espacios', name: 'refrescar' })).toThrow(CustomIdError);
    expect(() => buildCustomId({ namespace: 'ping', name: 'con espacios' })).toThrow(CustomIdError);
    expect(() => buildCustomId({ namespace: 'ping', name: 'con_espacios' })).toThrow(CustomIdError);
    expect(() => buildCustomId({ namespace: 'Mal', name: 'refrescar' })).not.toThrow();
  });

  it('rechaza versiones sin formato vN', () => {
    expect(() => buildCustomId({ namespace: 'ping', name: 'refrescar', version: '2' })).toThrow(CustomIdError);
    expect(() => buildCustomId({ namespace: 'ping', name: 'refrescar', version: 'version' })).toThrow(CustomIdError);
  });

  it('rechaza argumentos que contienen el separador', () => {
    expect(() => buildCustomId({ namespace: 'a', name: 'b', args: ['con:dos puntos'] })).toThrow(CustomIdError);
  });

  it('rechaza identificadores que superan el límite de Discord', () => {
    const largo = 'x'.repeat(95);
    expect(() => buildCustomId({ namespace: 'ns', name: largo })).toThrow(CustomIdError);
  });
});

describe('parseCustomId', () => {
  it('reconstruye las partes de un identificador del framework', () => {
    expect(parseCustomId('ping:refrescar:v1')).toEqual({
      namespace: 'ping',
      name: 'refrescar',
      version: 'v1',
      args: [],
    });
  });

  it('preserva los argumentos posicionales', () => {
    expect(parseCustomId('menu:elegir:v2:a:b')?.args).toEqual(['a', 'b']);
  });

  it('devuelve null ante formatos no reconocidos', () => {
    expect(parseCustomId('solo-dos')).toBeNull();
    expect(parseCustomId('ping:refrescar:v1:')).not.toBeNull(); // arg vacío permitido
    expect(parseCustomId('Ping:refrescar:v1')).toBeNull();
    expect(parseCustomId('ping:refrescar:2')).toBeNull();
    expect(parseCustomId('ping:refrescar:v1:con:dos')).not.toBeNull(); // args con vacíos
  });
});
