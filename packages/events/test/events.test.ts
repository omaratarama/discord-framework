import { describe, expect, it, vi } from 'vitest';
import { Events } from 'discord.js';
import {
  createEventManager,
  createEventRegistry,
  defineEvent,
  EventRegistrationError,
} from '@framework/events';
import { createLogger, type Logger } from '@framework/logger';
import { fakeClient } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

describe('defineEvent: validación', () => {
  it('acepta un listener válido', () => {
    const listener = defineEvent({
      id: 'log-operatividad',
      name: Events.ClientReady,
      once: true,
      execute: () => undefined,
    });
    expect(listener.id).toBe('log-operatividad');
  });

  it('rechaza ids que no son slugs', () => {
    expect(() =>
      defineEvent({ id: 'Mal_ID', name: Events.ClientReady, execute: () => undefined }),
    ).toThrow(EventRegistrationError);
  });

  it('rechaza ejecutores que no son función', () => {
    const ejecutor = undefined as unknown as () => void;
    expect(() =>
      defineEvent({ id: 'x', name: Events.ClientReady, execute: ejecutor }),
    ).toThrow('execute');
  });
});

describe('EventRegistry', () => {
  it('registra y consulta por id, con deduplicación', () => {
    const registry = createEventRegistry();
    const listener = defineEvent({ id: 'log', name: Events.ClientReady, execute: () => undefined });
    registry.register(listener);
    expect(registry.get('log')).toBe(listener);
    expect(registry.size).toBe(1);
    expect(() => registry.register(listener)).toThrow(EventRegistrationError);
  });

  it('permite varios listeners para el mismo evento con ids distintos', () => {
    const registry = createEventRegistry();
    registry.register(defineEvent({ id: 'a', name: Events.MessageCreate, execute: () => undefined }));
    registry.register(defineEvent({ id: 'b', name: Events.MessageCreate, execute: () => undefined }));
    expect(registry.size).toBe(2);
  });
});

describe('EventManager: adjuntado y ejecución', () => {
  it('adjunta listeners con on y once según la definición', () => {
    const manager = createEventManager({ logger, botId: 'prueba' });
    manager.register(defineEvent({ id: 'normal', name: Events.GuildCreate, execute: () => undefined }));
    manager.register(defineEvent({ id: 'unico', name: Events.ClientReady, once: true, execute: () => undefined }));

    const cliente = fakeClient();
    manager.attach(cliente);

    expect(cliente.on).toHaveBeenCalledWith(Events.GuildCreate, expect.any(Function));
    expect(cliente.once).toHaveBeenCalledWith(Events.ClientReady, expect.any(Function));
    expect(cliente.on).toHaveBeenCalledTimes(1);
    expect(cliente.once).toHaveBeenCalledTimes(1);
  });

  it('ejecuta el listener con los argumentos del evento y el contexto', async () => {
    const execute = vi.fn(async () => undefined);
    const manager = createEventManager({ logger, botId: 'prueba' });
    manager.register(defineEvent({ id: 'listo', name: Events.ClientReady, once: true, execute }));

    const cliente = fakeClient();
    manager.attach(cliente);
    const listener = (cliente.once as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as (
      ...args: unknown[]
    ) => void;
    listener(cliente);

    await new Promise((resolver) => setTimeout(resolver, 0));
    expect(execute).toHaveBeenCalledTimes(1);
    const [args, contexto] = execute.mock.calls[0] as unknown as [[unknown], { botId: string }];
    expect(args[0]).toBe(cliente);
    expect(contexto.botId).toBe('prueba');
  });

  it('aísla los errores de un listener sin afectar a los demás', async () => {
    const execute = vi.fn(async () => undefined);
    const manager = createEventManager({ logger, botId: 'prueba' });
    manager.register(
      defineEvent({
        id: 'falla',
        name: Events.GuildCreate,
        execute: () => {
          throw new Error('fallo simulado');
        },
      }),
    );
    manager.register(defineEvent({ id: 'sano', name: Events.GuildCreate, execute }));

    const cliente = fakeClient();
    manager.attach(cliente);
    const llamadas = (cliente.on as ReturnType<typeof vi.fn>).mock.calls as unknown as [
      string,
      (...args: unknown[]) => void,
    ][];
    for (const [, listener] of llamadas) {
      listener({});
    }
    await new Promise((resolver) => setTimeout(resolver, 0));

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('desregistra los listeners al hacer detach', () => {
    const manager = createEventManager({ logger, botId: 'prueba' });
    manager.register(defineEvent({ id: 'log', name: Events.GuildCreate, execute: () => undefined }));

    const cliente = fakeClient();
    manager.attach(cliente);
    const listener = (cliente.on as ReturnType<typeof vi.fn>).mock.calls[0]?.[1];

    manager.detach(cliente);
    expect(cliente.off).toHaveBeenCalledWith(Events.GuildCreate, listener);
  });

  it('evita duplicados por id dentro del mismo bot', () => {
    const manager = createEventManager({ logger, botId: 'prueba' });
    const listener = defineEvent({ id: 'log', name: Events.GuildCreate, execute: () => undefined });
    manager.register(listener);
    expect(() => manager.register(listener)).toThrow(EventRegistrationError);
  });

  it('aísla los registros entre bots (gestores independientes)', () => {
    const managerA = createEventManager({ logger, botId: 'a' });
    const managerB = createEventManager({ logger, botId: 'b' });
    const listenerA = defineEvent({ id: 'log', name: Events.GuildCreate, execute: () => undefined });
    managerA.register(listenerA);

    expect(managerA.size).toBe(1);
    expect(managerB.size).toBe(0);

    const clienteB = fakeClient();
    managerB.attach(clienteB);
    expect(clienteB.on).not.toHaveBeenCalled();
    expect(clienteB.once).not.toHaveBeenCalled();
  });
});
