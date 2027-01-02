import { describe, expect, it } from 'vitest';
import { createLogger, type Logger } from '@framework/logger';
import { defineModule, createModuleManager } from '@framework/modules';
import { createScheduler, defineTask } from '@framework/scheduler';
import { createMetricsRegistry } from '@framework/metrics';
import { createCooldownManager, createMemoryLimitsStorage, createRateLimiter } from '@framework/limits';
import { capacidadesSimuladas } from './capacidades';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Transversales simulados (equivalente a los que Core construye por bot). */
async function transversalesPrueba(botId: string, informes?: unknown[]) {
  const storage = createMemoryLimitsStorage({ namespace: `${botId}:limits` });
  const errores = {
    report: (error: unknown): void => {
      informes?.push(error);
    },
  };
  const scheduler = createScheduler({ logger, botId });
  await scheduler.start(); // Core inicia el planificador antes de instalar módulos.
  return {
    scheduler,
    metrics: createMetricsRegistry(),
    cooldowns: createCooldownManager({ storage, logger }),
    rateLimiter: createRateLimiter({ storage, logger }),
    errores,
  };
}

describe('módulos con transversales', () => {
  it('un módulo registra tareas propias y al detenerse se cancelan', async () => {
    const ejecutadas: string[] = [];
    const t = await transversalesPrueba('mod-bot');
    const manager = createModuleManager({ logger, botId: 'mod-bot', mode: 'development' });
    await manager.install(
      [
        {
          module: defineModule({
            id: 'example-scheduler',
            version: '1.0.0',
            setup: ({ tasks }) => {
              tasks.register(
                defineTask({
                  id: 'pulso',
                  schedule: { intervalMs: 15 },
                  execute: ({ taskId }) => {
                    ejecutadas.push(taskId);
                  },
                }),
              );
            },
          }),
        },
      ],
      {
        ...capacidadesSimuladas().capacidades,
        scheduler: t.scheduler,
        metrics: t.metrics,
        cooldowns: t.cooldowns,
        rateLimiter: t.rateLimiter,
        errors: t.errores,
      },
    );
    await manager.startAll();
    await esperar(60);
    expect(ejecutadas.length).toBeGreaterThanOrEqual(2);
    expect(ejecutadas[0]).toBe('mod:example-scheduler:pulso'); // id acotado al módulo
    expect(t.scheduler.taskIds()).toContain('mod:example-scheduler:pulso');

    await manager.stopAll(); // la parada del módulo cancela SUS tareas
    expect(t.scheduler.taskIds()).not.toContain('mod:example-scheduler:pulso');
    const longitud = ejecutadas.length;
    await esperar(50);
    expect(ejecutadas.length).toBe(longitud); // sin temporizadores huérfanos
    await t.scheduler.stop();
  });

  it('un módulo desactivado no registra tareas ni series de métricas', async () => {
    const t = await transversalesPrueba('mod-off');
    const manager = createModuleManager({ logger, botId: 'mod-off', mode: 'development' });
    await manager.install(
      [
        {
          module: defineModule({
            id: 'apagado',
            version: '1.0.0',
            setup: ({ tasks, metrics }) => {
              tasks.register(defineTask({ id: 'nunca', schedule: { intervalMs: 5 }, execute: () => undefined }));
              metrics.counter('nunca').increment();
            },
          }),
          enabled: false,
        },
      ],
      {
        ...capacidadesSimuladas().capacidades,
        scheduler: t.scheduler,
        metrics: t.metrics,
        cooldowns: t.cooldowns,
        rateLimiter: t.rateLimiter,
        errors: t.errores,
      },
    );
    await manager.startAll();
    await esperar(40);
    expect(t.scheduler.taskIds()).toEqual([]);
    expect(t.metrics.snapshotDePrefijo('module.').length).toBe(0);
    await manager.stopAll();
    await t.scheduler.stop();
  });

  it('las métricas del módulo quedan en su propio espacio (sin fugas entre módulos)', async () => {
    const t = await transversalesPrueba('mod-metrics');
    const manager = createModuleManager({ logger, botId: 'mod-metrics', mode: 'development' });
    await manager.install(
      [
        {
          module: defineModule({
            id: 'example-hello',
            version: '1.0.0',
            setup: ({ metrics }) => {
              metrics.counter('saludos').increment();
            },
          }),
        },
        {
          module: defineModule({
            id: 'example-events',
            version: '1.0.0',
            setup: ({ metrics }) => {
              metrics.gauge('escuchando').set(1);
            },
          }),
        },
      ],
      {
        ...capacidadesSimuladas().capacidades,
        scheduler: t.scheduler,
        metrics: t.metrics,
        cooldowns: t.cooldowns,
        rateLimiter: t.rateLimiter,
        errors: t.errores,
      },
    );
    const propiasHello = t.metrics.snapshotDePrefijo('module.example-hello.');
    expect(propiasHello).toHaveLength(1);
    expect(propiasHello[0]?.name).toBe('module.example-hello.saludos');
    expect(t.metrics.snapshotDePrefijo('module.example-events.')).toHaveLength(1);
    await manager.stopAll();
    await t.scheduler.stop();
  });

  it('un módulo usa cooldowns con claves acotadas y reporta errores', async () => {
    const informes: unknown[] = [];
    const t = await transversalesPrueba('mod-lim', informes);
    const manager = createModuleManager({ logger, botId: 'mod-lim', mode: 'development' });
    const resultados: boolean[] = [];
    await manager.install(
      [
        {
          module: defineModule({
            id: 'example-limits',
            version: '1.0.0',
            setup: async ({ limits, errors }) => {
              const primera = await limits.cooldown({ commandName: 'accion', userId: 'ana' }, { duration: 5_000 });
              const segunda = await limits.cooldown({ commandName: 'accion', userId: 'ana' }, { duration: 5_000 });
              resultados.push(primera.allowed, segunda.allowed);
              try {
                throw new Error('fallo interno del módulo');
              } catch (error) {
                errors.report(error, { commandName: 'accion' });
              }
            },
          }),
        },
      ],
      {
        ...capacidadesSimuladas().capacidades,
        scheduler: t.scheduler,
        metrics: t.metrics,
        cooldowns: t.cooldowns,
        rateLimiter: t.rateLimiter,
        errors: t.errores,
      },
    );
    expect(resultados).toEqual([true, false]); // consume y bloquea
    expect(informes).toHaveLength(1);
    expect((informes[0] as Error).message).toBe('fallo interno del módulo');
    await manager.stopAll();
    await t.scheduler.stop();
  });

  it('dos gestores (bots) con el mismo módulo no comparten cooldowns', async () => {
    const gestores = await Promise.all(
      ['bot-x', 'bot-y'].map(async (botId) => {
        const t = await transversalesPrueba(`${botId}-mod`);
        const manager = createModuleManager({ logger, botId, mode: 'development' });
        return { t, manager };
      }),
    );
    for (const { t, manager } of gestores) {
      await manager.install(
        [
          {
            module: defineModule({
              id: 'example-limits',
              version: '1.0.0',
              setup: async ({ limits }) => {
                await limits.cooldown({ commandName: 'accion', userId: 'ana' }, { duration: 5_000 });
              },
            }),
          },
        ],
        {
          ...capacidadesSimuladas().capacidades,
          scheduler: t.scheduler,
          metrics: t.metrics,
          cooldowns: t.cooldowns,
          rateLimiter: t.rateLimiter,
          errors: t.errores,
        },
      );
    }
    const consumo = async (indice: number): Promise<boolean> => {
      const { t } = gestores[indice] ?? { t: undefined as never };
      const consumoResultado = await t.cooldowns.consume(
        { commandName: 'mod:example-limits:accion', userId: 'ana' },
        { duration: 5_000 },
      );
      return consumoResultado.allowed;
    };
    expect(await consumo(0)).toBe(false); // bot-x ya consumió en setup
    expect(await consumo(1)).toBe(false); // bot-y también (independientes pero activos)
    // Un tercer bot nuevo sí puede: namespaces distintos por bot.
    const tercero = await transversalesPrueba('bot-z-mod');
    expect(
      (await tercero.cooldowns.consume({ commandName: 'mod:example-limits:accion', userId: 'ana' }, { duration: 5_000 })).allowed,
    ).toBe(true);
    for (const { manager, t } of gestores) {
      await manager.stopAll();
      await t.scheduler.stop();
    }
    await tercero.scheduler.stop();
  });
});
