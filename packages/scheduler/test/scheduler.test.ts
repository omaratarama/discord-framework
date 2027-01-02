import { describe, expect, it } from 'vitest';
import { createLogger, type Logger } from '@framework/logger';
import { defineTask, siguienteEjecucion, validarCron } from '@framework/scheduler';
import { createScheduler, SchedulerConfigError, TaskRegistrationError } from '@framework/scheduler';
import type { TaskExecutionInfo } from '@framework/scheduler';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const esperar = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));

describe('cron (croner)', () => {
  it('valida expresiones y calcula la siguiente ejecución en zona horaria', () => {
    expect(validarCron('*/5 * * * *')).toBe(true);
    expect(validarCron('expresión inválida')).toBe(false);
    const desde = new Date('2027-01-02T10:07:30Z');
    const utc = siguienteEjecucion('30 11 * * *', 'UTC', desde);
    expect(utc?.toISOString()).toBe('2027-01-02T11:30:00.000Z');
  });

  it('la zona horaria cambia la hora de ejecución (Europe/Madrid, CET)', () => {
    const desde = new Date('2027-01-02T10:00:00Z');
    const madrid = siguienteEjecucion('0 12 * * *', 'Europe/Madrid', desde);
    // 12:00 en Madrid (CET, UTC+1) equivale a 11:00 UTC en enero.
    expect(madrid?.toISOString()).toBe('2027-01-02T11:00:00.000Z');
    const utc = siguienteEjecucion('0 12 * * *', 'UTC', desde);
    expect(utc?.toISOString()).toBe('2027-01-02T12:00:00.000Z');
  });
});

describe('defineTask', () => {
  it('valida id, programación única y zona horaria', () => {
    expect(() => defineTask({ id: 'Mal id', schedule: { intervalMs: 10 }, execute: () => undefined })).toThrow(
      SchedulerConfigError,
    );
    expect(() =>
      defineTask({ id: 't', schedule: { intervalMs: 10, cron: '* * * * *' }, execute: () => undefined }),
    ).toThrow(SchedulerConfigError);
    expect(() => defineTask({ id: 't', schedule: { intervalMs: -1 }, execute: () => undefined })).toThrow(
      SchedulerConfigError,
    );
    expect(() =>
      defineTask({ id: 't', schedule: { cron: 'no cron' }, execute: () => undefined }),
    ).toThrow(SchedulerConfigError);
    expect(() =>
      defineTask({ id: 't', schedule: { intervalMs: 10 }, timezone: 'No/Zona', execute: () => undefined }),
    ).toThrow(SchedulerConfigError);
  });
});

describe('Scheduler', () => {
  it('ejecuta tareas por intervalo y las cancela al parar', async () => {
    const ejecuciones: number[] = [];
    const scheduler = createScheduler({ logger });
    scheduler.register(
      defineTask({
        id: 'latido',
        schedule: { intervalMs: 20 },
        execute: () => {
          ejecuciones.push(Date.now());
        },
      }),
    );
    await scheduler.start();
    await esperar(90);
    await scheduler.stop();
    const trasParada = ejecuciones.length;
    await esperar(60);
    expect(ejecuciones.length).toBe(trasParada); // sin temporizadores huérfanos
    expect(trasParada).toBeGreaterThanOrEqual(2);
    const salud = await scheduler.health();
    expect(salud.healthy).toBe(false); // detenido
  });

  it('tarea de fecha única se retira tras ejecutarse (once implícito)', async () => {
    const corridas: string[] = [];
    const scheduler = createScheduler({ logger });
    scheduler.register(
      defineTask({
        id: 'unica',
        schedule: { at: new Date(Date.now() + 20) },
        execute: ({ taskId }) => {
          corridas.push(taskId);
        },
      }),
    );
    await scheduler.start();
    await esperar(80);
    expect(corridas).toEqual(['unica']);
    expect(scheduler.stateOf('unica')).toBe('done');
    expect(scheduler.size).toBe(1);
    await scheduler.stop();
  });

  it('cancela una tarea concreta y rechaza ids duplicados y fechas pasadas', async () => {
    const scheduler = createScheduler({ logger });
    const tarea = defineTask({ id: 'x', schedule: { intervalMs: 10_000 }, execute: () => undefined });
    scheduler.register(tarea);
    expect(() => scheduler.register(tarea)).toThrow(TaskRegistrationError);
    expect(() =>
      scheduler.register(defineTask({ id: 'pasada', schedule: { at: new Date(Date.now() - 5) }, execute: () => undefined })),
    ).toThrow(TaskRegistrationError);
    await scheduler.start();
    expect(scheduler.pause('x')).toBe(true);
    expect(scheduler.stateOf('x')).toBe('paused');
    expect(scheduler.resume('x')).toBe(true);
    expect(scheduler.stateOf('x')).toBe('scheduled');
    expect(scheduler.cancel('x')).toBe(true);
    expect(scheduler.cancel('x')).toBe(false);
    await scheduler.stop();
  });

  it('pausa y reanuda una tarea por intervalo', async () => {
    let ejecutadas = 0;
    const scheduler = createScheduler({ logger });
    scheduler.register(
      defineTask({ id: 'p', schedule: { intervalMs: 15 }, execute: () => { ejecutadas += 1; } }),
    );
    await scheduler.start();
    await esperar(40);
    scheduler.pause('p');
    const enPausa = ejecutadas;
    await esperar(50);
    expect(ejecutadas).toBe(enPausa);
    scheduler.resume('p');
    await esperar(45);
    expect(ejecutadas).toBeGreaterThan(enPausa);
    await scheduler.stop();
  });

  it('un error de tarea no detiene el planificador y llega a los hooks', async () => {
    const resultados: TaskExecutionInfo[] = [];
    const errores: unknown[] = [];
    const scheduler = createScheduler({
      logger,
      onTaskResult: (info) => resultados.push(info),
      onTaskError: (info) => errores.push(info.error),
    });
    scheduler.register(
      defineTask({
        id: 'falla',
        schedule: { intervalMs: 20 },
        execute: () => {
          throw new Error('fallo deliberado de tarea');
        },
      }),
    );
    scheduler.register(
      defineTask({
        id: 'sana',
        schedule: { intervalMs: 20 },
        execute: () => undefined,
      }),
    );
    await scheduler.start();
    await esperar(70);
    await scheduler.stop();
    expect(errores.length).toBeGreaterThanOrEqual(1);
    expect(resultados.some((r) => r.taskId === 'falla' && r.outcome === 'error')).toBe(true);
    expect(resultados.some((r) => r.taskId === 'sana' && r.outcome === 'ok')).toBe(true);
  });

  it('previene el solapamiento de una misma tarea: programación secuencial', async () => {
    let activas = 0;
    let solapadas = 0;
    const scheduler = createScheduler({ logger });
    scheduler.register(
      defineTask({
        id: 'lenta',
        schedule: { intervalMs: 15 },
        execute: async () => {
          activas += 1;
          if (activas > 1) {
            solapadas += 1;
          }
          await esperar(60); // más lenta que el intervalo
          activas -= 1;
        },
      }),
    );
    await scheduler.start();
    await esperar(150);
    await scheduler.stop();
    expect(solapadas).toBe(0); // nunca concurrentes: el siguiente disparo espera a la ejecución
  });

  it('zona horaria explícita: tarea cron en Europe/Madrid ejecuta en el minuto local', async () => {
    const minutosEjecutados: number[] = [];
    // Minuto siguiente en Madrid: la tarea cron debe disparar en ≤ 60 s reales.
    const ahoraMadrid = new Date(Date.now() + 65_000).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' });
    const minuto = Number(ahoraMadrid.split(':')[1]);
    const scheduler = createScheduler({ logger, timezone: 'Europe/Madrid' });
    scheduler.register(
      defineTask({
        id: 'madrid',
        schedule: { cron: `${minuto} * * * *` },
        execute: ({ runAt }) => {
          const minutoLocal = Number(
            new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', minute: 'numeric' }).format(runAt),
          );
          minutosEjecutados.push(minutoLocal);
        },
      }),
    );
    await scheduler.start();
    const inicio = Date.now();
    while (minutosEjecutados.length === 0 && Date.now() - inicio < 65_000) {
      await esperar(500);
    }
    await scheduler.stop();
    expect(minutosEjecutados.length).toBeGreaterThanOrEqual(1);
    expect(minutosEjecutados[0]).toBe(minuto);
  }, 70_000);

  it('cancelByOwner retira las tareas de un módulo y solo esas', async () => {
    const scheduler = createScheduler({ logger });
    scheduler.register(defineTask({ id: 'bot-task', schedule: { intervalMs: 60_000 }, execute: () => undefined }));
    scheduler.register(defineTask({ id: 'mod-task', schedule: { intervalMs: 60_000 }, execute: () => undefined }), 'example-mod');
    scheduler.register(defineTask({ id: 'otra', schedule: { intervalMs: 60_000 }, execute: () => undefined }), 'example-mod');
    await scheduler.start();
    expect(scheduler.cancelByOwner('example-mod')).toBe(2);
    expect(scheduler.taskIds()).toEqual(['bot-task']);
    await scheduler.stop();
  });
});
