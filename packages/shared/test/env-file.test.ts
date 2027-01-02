import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyEnvVars, EnvFileError, parseEnvContent, readEnvFile } from '@framework/shared';

describe('parseo de archivos .env', () => {
  it('parsea asignaciones, comentarios, líneas vacías y comillas', () => {
    const values = parseEnvContent(
      [
        '# comentario inicial',
        '',
        'CLAVE=valor',
        'CON_ESPACIOS="valor con espacios"',
        'COMILLA_SIMPLE=\'otro valor\'',
        'VACIA=',
        'export EXPORTADA=con-prefijo',
      ].join('\n'),
    );
    expect(values['CLAVE']).toBe('valor');
    expect(values['CON_ESPACIOS']).toBe('valor con espacios');
    expect(values['COMILLA_SIMPLE']).toBe('otro valor');
    expect(values['VACIA']).toBe('');
    expect(values['EXPORTADA']).toBe('con-prefijo');
  });

  it('ignora el BOM de archivos guardados en Windows', () => {
    const conBom = `${String.fromCharCode(0xfeff)}CLAVE=valor`;
    expect(parseEnvContent(conBom)['CLAVE']).toBe('valor');
  });

  it('rechaza líneas sin asignación', () => {
    expect(() => parseEnvContent('línea sin igualdad')).toThrow(EnvFileError);
  });

  it('rechaza nombres de variable inválidos', () => {
    expect(() => parseEnvContent('123-invalido=valor')).toThrow(EnvFileError);
  });
});

describe('readEnvFile', () => {
  it('devuelve found:false si el archivo no existe', () => {
    const result = readEnvFile('/tmp/ruta-que-no-existe-.env');
    expect(result.found).toBe(false);
    expect(result.values).toEqual({});
  });

  it('lee variables de un archivo real', () => {
    const dir = mkdtempSync(join(tmpdir(), 'env-'));
    try {
      const path = join(dir, '.env');
      writeFileSync(path, 'TOKEN="secreto-local"\nNIVEL=debug\n', 'utf8');
      const result = readEnvFile(path);
      expect(result.found).toBe(true);
      expect(result.values['TOKEN']).toBe('secreto-local');
      expect(result.values['NIVEL']).toBe('debug');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('applyEnvVars', () => {
  it('no sobrescribe variables ya definidas', () => {
    const target: Record<string, string | undefined> = {
      EXISTENTE: 'original',
      PENDIENTE: undefined,
    };
    const aplicadas = applyEnvVars(
      { EXISTENTE: 'nueva', NUEVA: 'valor', PENDIENTE: 'asignada' },
      target,
    );
    expect(aplicadas).toBe(2);
    expect(target['EXISTENTE']).toBe('original');
    expect(target['NUEVA']).toBe('valor');
    expect(target['PENDIENTE']).toBe('asignada');
  });
});
