import { describe, expect, it } from 'vitest';
import { appendSchemaToPostgresUrl, assertPostgresUrl, describePostgresUrl } from '@framework/database';

describe('assertPostgresUrl', () => {
  it('acepta los protocolos postgresql:// y postgres://', () => {
    expect(() => assertPostgresUrl('postgresql://localhost:5432/bot')).not.toThrow();
    expect(() => assertPostgresUrl('postgres://localhost:5432/bot')).not.toThrow();
  });

  it('rechaza otros protocolos y URLs inválidas', () => {
    expect(() => assertPostgresUrl('file:/home/no-es-postgres')).toThrow('postgresql://');
    expect(() => assertPostgresUrl('redis://localhost:6379')).toThrow('postgresql://');
    expect(() => assertPostgresUrl('sin-esquema')).toThrow('no es válida');
  });
});

describe('appendSchemaToPostgresUrl', () => {
  it('añade schema cuando no hay parámetros', () => {
    expect(appendSchemaToPostgresUrl('postgresql://usuario:clave@localhost:5432/bot', 'principal')).toBe(
      'postgresql://usuario:clave@localhost:5432/bot?schema=principal',
    );
  });

  it('respeta parámetros existentes', () => {
    expect(appendSchemaToPostgresUrl('postgresql://localhost/bot?connection_limit=5', 'principal')).toBe(
      'postgresql://localhost/bot?connection_limit=5&schema=principal',
    );
  });

  it('sustituye un schema previo', () => {
    expect(appendSchemaToPostgresUrl('postgresql://localhost/bot?schema=public', 'principal')).toBe(
      'postgresql://localhost/bot?schema=principal',
    );
  });

  it('devuelve la URL sin cambios si no hay schema', () => {
    expect(appendSchemaToPostgresUrl('postgresql://localhost/bot')).toBe('postgresql://localhost/bot');
    expect(appendSchemaToPostgresUrl('postgresql://localhost/bot', '   ')).toBe('postgresql://localhost/bot');
  });

  it('lanza con una URL inválida', () => {
    expect(() => appendSchemaToPostgresUrl('sin-esquema-invalido', 'principal')).toThrow('URL de PostgreSQL');
  });
});

describe('describePostgresUrl', () => {
  it('describe el destino sin exponer credenciales', () => {
    const descripcion = describePostgresUrl('postgresql://usuario:supersecreto@localhost:5432/bot_principal');
    expect(descripcion).toContain("host 'localhost:5432'");
    expect(descripcion).toContain("base 'bot_principal'");
    expect(descripcion).not.toContain('supersecreto');
  });

  it('incluye el esquema cuando está presente', () => {
    const descripcion = describePostgresUrl('postgresql://localhost:5432/compartida?schema=bot_prueba');
    expect(descripcion).toContain("esquema 'bot_prueba'");
  });

  it('degrade con elegancia ante una URL inválida', () => {
    expect(describePostgresUrl('no-es-url')).toBe('(URL no analizable)');
  });
});
