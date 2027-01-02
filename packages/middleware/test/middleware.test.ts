import { describe, expect, it, vi } from 'vitest';
import { createLogger, type Logger } from '@framework/logger';
import {
  createMiddlewareChain,
  defineMiddleware,
  MiddlewareDefinitionError,
  type ActionContext,
} from '@framework/middleware';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

/** Contexto de prueba con la información de acción que usan las integraciones. */
function contexto(accion = 'comando:ping'): ActionContext {
  return { logger, botId: 'prueba', action: { source: 'command', id: accion, userId: 'ana' } };
}

describe('defineMiddleware', () => {
  it('valida id y ejecutor', () => {
    expect(() => defineMiddleware({ id: 'Mal', execute: async () => undefined })).toThrow('slug');
    expect(() => defineMiddleware({ id: 'valido', execute: 3 as unknown as () => Promise<void> })).toThrow('execute');
    expect(() => defineMiddleware({ id: 'valido', priority: 1.5, execute: async () => undefined })).toThrow('entero');
  });
});

describe('MiddlewareChain', () => {
  it('ejecuta en orden de registro y el handler al final', async () => {
    const orden: string[] = [];
    const cadena = createMiddlewareChain<ActionContext>();
    cadena.use(defineMiddleware({
      id: 'uno',
      async execute(_c, next) {
        orden.push('uno:antes');
        await next();
        orden.push('uno:despues');
      },
    }));
    cadena.use(defineMiddleware({
      id: 'dos',
      async execute(_c, next) {
        orden.push('dos:antes');
        await next();
        orden.push('dos:despues');
      },
    }));
    const handler = vi.fn(async () => {
      orden.push('handler');
    });

    const ejecutado = await cadena.run(contexto(), handler);
    expect(ejecutado).toBe(true);
    expect(orden).toEqual(['uno:antes', 'dos:antes', 'handler', 'dos:despues', 'uno:despues']);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('respeta prioridades: mayor prioridad se ejecuta antes', async () => {
    const orden: string[] = [];
    const cadena = createMiddlewareChain<ActionContext>();
    cadena.use(defineMiddleware({
      id: 'baja',
      priority: 0,
      async execute(_c, next) {
        orden.push('baja');
        await next();
      },
    }));
    cadena.use(defineMiddleware({
      id: 'alta',
      priority: 50,
      async execute(_c, next) {
        orden.push('alta');
        await next();
      },
    }));
    await cadena.run(contexto(), async () => {
      orden.push('handler');
    });
    expect(orden).toEqual(['alta', 'baja', 'handler']);
  });

  it('interrumpe la cadena cuando no se llama a next', async () => {
    const handler = vi.fn(async () => undefined);
    const despues = vi.fn(async () => undefined);
    const cadena = createMiddlewareChain<ActionContext>();
    cadena.use(defineMiddleware({
      id: 'cortante',
      async execute() {
        // No llama a next: el resto de la cadena y el handler no se ejecutan.
      },
    }));
    cadena.use(defineMiddleware({ id: 'posterior', execute: despues }));

    const ejecutado = await cadena.run(contexto(), handler);
    expect(ejecutado).toBe(false);
    expect(handler).not.toHaveBeenCalled();
    expect(despues).not.toHaveBeenCalled();
  });

  it('propaga los errores de forma controlada', async () => {
    const cadena = createMiddlewareChain<ActionContext>();
    cadena.use(defineMiddleware({
      id: 'lanza',
      async execute() {
        throw new Error('fallo simulado del middleware');
      },
    }));
    await expect(cadena.run(contexto(), async () => undefined)).rejects.toThrow('fallo simulado');
  });

  it('permite al middleware capturar errores del handler', async () => {
    const capturado: string[] = [];
    const cadena = createMiddlewareChain<ActionContext>();
    cadena.use(defineMiddleware({
      id: 'captura',
      async execute(_c, next) {
        try {
          await next();
        } catch (error) {
          capturado.push((error as Error).message);
        }
      },
    }));
    const ejecutado = await cadena.run(contexto(), async () => {
      throw new Error('fallo del handler');
    });
    expect(ejecutado).toBe(true);
    expect(capturado).toEqual(['fallo del handler']);
  });

  it('rechaza registros duplicados por id', () => {
    const cadena = createMiddlewareChain<ActionContext>();
    cadena.use(defineMiddleware({ id: 'repetido', execute: async (_c, next) => { await next(); } }));
    expect(() => cadena.use(defineMiddleware({ id: 'repetido', execute: async (_c, next) => { await next(); } }))).toThrow(
      MiddlewareDefinitionError,
    );
  });

  it('comparte el contexto tipado con todos los middleware', async () => {
    const vistos: ActionContext[] = [];
    const cadena = createMiddlewareChain<ActionContext>();
    for (const id of ['a', 'b']) {
      cadena.use(defineMiddleware({
        id,
        async execute(contextoActual, next) {
          vistos.push(contextoActual);
          await next();
        },
      }));
    }
    const ctx = contexto('boton:accion:v1');
    await cadena.run(ctx, async () => undefined);
    expect(vistos).toEqual([ctx, ctx]);
  });

  it('aísla instancias entre bots', async () => {
    const handlerA = vi.fn(async () => undefined);
    const handlerB = vi.fn(async () => undefined);
    const cadenaA = createMiddlewareChain<ActionContext>();
    const cadenaB = createMiddlewareChain<ActionContext>();
    cadenaA.use(defineMiddleware({ id: 'solo-a', execute: async (_c, next) => { await next(); } }));

    await cadenaA.run({ logger, botId: 'a', action: { source: 'command', id: 'x', userId: '1' } }, handlerA);
    await cadenaB.run({ logger, botId: 'b', action: { source: 'command', id: 'x', userId: '1' } }, handlerB);

    expect(handlerA).toHaveBeenCalledTimes(1);
    expect(handlerB).toHaveBeenCalledTimes(1); // El handler corre, pero sin el middleware de A.
    expect(cadenaB.size).toBe(0);
    expect(cadenaA.size).toBe(1);
  });
});
