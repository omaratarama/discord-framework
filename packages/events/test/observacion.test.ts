import { describe, expect, it } from 'vitest';
import { Events } from 'discord.js';
import { createEventManager, defineEvent, type EventObservation } from '@framework/events';
import { createLogger, type Logger } from '@framework/logger';
import { fakeClient } from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

describe('EventManager con observador de resultados', () => {
  it('notifica ok con duración para un listener correcto', async () => {
    const observaciones: EventObservation[] = [];
    const manager = createEventManager({
      logger,
      botId: 'b',
      onResult: (o) => observaciones.push(o),
    });
    const evento = defineEvent({
      id: 'log',
      name: Events.ClientReady,
      async execute() {
        await new Promise((r) => setTimeout(r, 10));
      },
    });
    await manager.invoke(evento, [], fakeClient());
    const observada = observaciones[0];
    expect(observada).toMatchObject({ id: 'log', name: Events.ClientReady, result: 'ok' });
    expect(observada?.durationMs).toBeGreaterThanOrEqual(8);
  });

  it('notifica error con el original cuando el listener falla (sin romper el flujo)', async () => {
    const observaciones: EventObservation[] = [];
    const manager = createEventManager({
      logger,
      botId: 'b',
      onResult: (o) => observaciones.push(o),
    });
    const evento = defineEvent({
      id: 'falla',
      name: Events.GuildCreate,
      execute() {
        throw new Error('listener roto');
      },
    });
    await expect(manager.invoke(evento, [], fakeClient())).resolves.toBeUndefined();
    expect(observaciones[0]?.result).toBe('error');
    expect((observaciones[0]?.error as Error).message).toBe('listener roto');
  });
});
