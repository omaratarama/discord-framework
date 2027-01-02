import { describe, expect, it } from 'vitest';
import { createLogger, type LogSink } from '@framework/logger';

function recolector(): { lines: string[]; sink: LogSink } {
  const lines: string[] = [];
  return { lines, sink: (line) => lines.push(line) };
}

describe('createLogger', () => {
  it('respeta el nivel configurado', () => {
    const { lines, sink } = recolector();
    const logger = createLogger({ level: 'warn', sink });
    logger.debug('no aparece');
    logger.info('no aparece');
    logger.warn('si aparece');
    logger.error('también');
    expect(lines.length).toBe(2);
    expect(lines.join('\n')).toContain('si aparece');
    expect(lines.join('\n')).toContain('también');
  });

  it('anida ámbitos con child', () => {
    const { lines, sink } = recolector();
    const logger = createLogger({ level: 'debug', scope: 'bot', sink });
    logger.child('database').info('hola');
    expect(lines.join('\n')).toContain('[bot:database]');
    expect(logger.child('otro').scope).toBe('bot:otro');
  });

  it('emite JSON con formato json', () => {
    const { lines, sink } = recolector();
    createLogger({ format: 'json', sink }).info('mensaje', { clave: 1 });
    const parsed = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    expect(parsed['message']).toBe('mensaje');
    expect(parsed['level']).toBe('info');
    expect((parsed['data'] as Record<string, unknown>)['clave']).toBe(1);
  });

  it('incluye los datos en formato pretty', () => {
    const { lines, sink } = recolector();
    createLogger({ sink }).info('mensaje', { clave: 'valor' });
    expect(lines.join('\n')).toContain('mensaje');
    expect(lines.join('\n')).toContain('"clave":"valor"');
  });

  it('expone el nivel activo', () => {
    expect(createLogger({ level: 'debug' }).level).toBe('debug');
    expect(createLogger().level).toBe('info');
  });
});
