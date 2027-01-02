import { describe, expect, it } from 'vitest';
import {
  createLogger,
  errorToLogData,
  maskSecrets,
  type LogSink,
  VALOR_REDACTADO,
} from '@framework/logger';

function recolector(): { lines: string[]; sink: LogSink } {
  const lines: string[] = [];
  return { lines, sink: (line) => lines.push(line) };
}

describe('logger con contexto estructurado', () => {
  it('withContext fusiona contexto en cada línea (pretty)', () => {
    const { lines, sink } = recolector();
    const logger = createLogger({ level: 'info', scope: 'bot-principal', sink });
    logger.withContext({ botId: 'bot-principal', commandName: 'ping' }).info('ejecutando');
    const linea = lines.join('\n');
    expect(linea).toContain('ctx=');
    expect(linea).toContain('"commandName":"ping"');
  });

  it('el contexto se propaga a los hijos y se puede ampliar', () => {
    const { lines, sink } = recolector();
    const logger = createLogger({ level: 'info', scope: 'bot', sink });
    const conModulo = logger.withContext({ moduleId: 'example-hello' });
    conModulo.child('task:latido').withContext({ taskId: 'latido' }).info('latido');
    const linea = lines.join('\n');
    expect(linea).toContain('"moduleId":"example-hello"');
    expect(linea).toContain('"taskId":"latido"');
  });

  it('JSON incluye el contexto en el campo ctx', () => {
    const { lines, sink } = recolector();
    const logger = createLogger({ level: 'info', format: 'json', sink });
    logger.withContext({ botId: 'x', taskId: 'y' }).info('mensaje');
    const registro = JSON.parse(lines[0] ?? '') as { ctx: Record<string, string>; message: string };
    expect(registro.ctx).toEqual({ botId: 'x', taskId: 'y' });
    expect(registro.message).toBe('mensaje');
  });

  it('la configuración por bot es independiente (nivel/formato propios)', () => {
    const a = recolector();
    const b = recolector();
    const loggerA = createLogger({ level: 'error', sink: a.sink });
    const loggerB = createLogger({ level: 'debug', sink: b.sink });
    loggerA.info('silencioso');
    loggerB.debug('visible');
    expect(a.lines).toHaveLength(0);
    expect(b.lines.join('\n')).toContain('visible');
  });
});

describe('enmascarado de secretos', () => {
  it('redacta campos sensibles sin mutar el original', () => {
    const datos = { token: 'secreto', anidado: { password: 'clave', visible: 'ok' } };
    const seguro = maskSecrets(datos);
    expect(seguro.token).toBe(VALOR_REDACTADO);
    expect(seguro.anidado?.password).toBe(VALOR_REDACTADO);
    expect(seguro.anidado?.visible).toBe('ok');
    expect(datos.token).toBe('secreto');
  });

  it('enmascara URLs con credenciales embebidas', () => {
    const salida = maskSecrets({
      url: 'postgresql://usuario:supersecreta@host:5432/bot',
      redis: 'redis://:clave@127.0.0.1:6379',
    }) as Record<string, string>;
    expect(salida.url).toBe('postgresql://usuario:***@host:5432/bot');
    expect(salida.redis).toBe('redis://:***@127.0.0.1:6379');
  });

  it('los registros redactan automáticamente los datos y el contexto', () => {
    const { lines, sink } = recolector();
    const logger = createLogger({ level: 'info', sink });
    logger.withContext({ botId: 'b' }).warn('problema', { apiKey: 'valor', visible: 1 });
    const linea = lines.join('\n');
    expect(linea).toContain(VALOR_REDACTADO);
    expect(linea).not.toContain('valor');
    expect(linea).toContain('visible');
  });

  it('los tokens tipo Discord se abrevian en los mensajes de datos', () => {
    const datos = maskSecrets({ paste: 'MTIzNDU2Nzg5MDEyMzQ1Njc4OTA' }) as Record<string, string>;
    expect(datos.paste).not.toBe('MTIzNDU2Nzg5MDEyMzQ1Njc4OTA');
  });
});

describe('errores estructurados en el registro', () => {
  it('errorToLogData serializa nombre, mensaje, traza y causas', () => {
    const causa = new Error('raíz');
    const error = new Error('externo', { cause: causa });
    const datos = errorToLogData(error);
    expect(datos.name).toBe('Error');
    expect(datos.message).toBe('externo');
    expect((datos.cause as Record<string, unknown>).message).toBe('raíz');
  });

  it('el logger serializa un Error embebido en data', () => {
    const { lines, sink } = recolector();
    const logger = createLogger({ level: 'info', format: 'json', sink });
    logger.error('fallo', { error: new Error('interno') });
    const registro = JSON.parse(lines[0] ?? '') as { data: { error: Record<string, unknown> } };
    expect(registro.data.error.message).toBe('interno');
    expect(typeof registro.data.error.name).toBe('string');
  });
});
