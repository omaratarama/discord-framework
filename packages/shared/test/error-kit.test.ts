import { describe, expect, it } from 'vitest';
import { classifyError, describeError, errorMessage } from '@framework/shared';

class CommandRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandRegistrationError';
  }
}

describe('classifyError', () => {
  it('clasifica por nombre de error conocido', () => {
    expect(classifyError(new CommandRegistrationError('x')).category).toBe('command');
    expect(classifyError(Object.assign(new Error('x'), { name: 'PrismaClientKnownRequestError' })).category).toBe('database');
    expect(classifyError(Object.assign(new Error('x'), { name: 'MaxRetriesPerRequestError' })).category).toBe('unknown');
    expect(classifyError(new TypeError('x')).category).toBe('infrastructure');
    expect(classifyError('cadena').category).toBe('unknown');
  });

  it('la pista de categoría explícita prevalece', () => {
    expect(classifyError(new Error('x'), { category: 'scheduler' }).category).toBe('scheduler');
  });

  it('en ejecución los fallos por acción son recuperables; en arranque no', () => {
    const runtime = classifyError(new CommandRegistrationError('x'));
    expect(runtime.recoverable).toBe(true);
    expect(runtime.severity).toBe('error');
    const arranque = classifyError(new CommandRegistrationError('x'), { phase: 'startup' });
    expect(arranque.recoverable).toBe(false);
    expect(arranque.severity).toBe('fatal');
  });

  it('categorías de infraestructura no son recuperables en ejecución', () => {
    expect(classifyError(new TypeError('x')).recoverable).toBe(false);
  });
});

describe('describeError', () => {
  it('serializa nombre, mensaje y traza breve', () => {
    const descripcion = describeError(new CommandRegistrationError('algo falló'));
    expect(descripcion.name).toBe('CommandRegistrationError');
    expect(descripcion.message).toBe('algo falló');
    expect(typeof descripcion.stack).toBe('string');
  });

  it('incluye la cadena de causas limitada', () => {
    const causa = new TypeError('interno');
    const externo = new Error('externo', { cause: causa });
    const descripcion = describeError(externo);
    expect(descripcion.cause).toMatchObject({ name: 'TypeError', message: 'interno' });
    expect((descripcion.cause as Record<string, unknown>).stack).toBeDefined();
  });

  it('no incluye causa para errores sin ella', () => {
    expect(describeError(new Error('simple')).cause).toBeUndefined();
  });

  it('errorMessage extrae el mensaje de unknown', () => {
    expect(errorMessage(new Error('mensaje'))).toBe('mensaje');
  });
});
