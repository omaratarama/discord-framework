import { describe, expect, it } from 'vitest';
import {
  createMetricsRegistry,
  MetricsCardinalityError,
  MetricsLabelError,
  MetricsNameError,
} from '@framework/metrics';

describe('MetricsRegistry', () => {
  it('contadores acumulan incrementos y la snapshot los expone', () => {
    const registro = createMetricsRegistry();
    registro.counter('commands.executed', { command: 'ping', outcome: 'executed' }).increment();
    registro.counter('commands.executed', { command: 'ping', outcome: 'executed' }).increment(4);
    const contador = registro.snapshot().find((m) => m.kind === 'counter' && m.name === 'commands.executed');
    expect(contador).toMatchObject({ kind: 'counter', value: 5, labels: { command: 'ping', outcome: 'executed' } });
  });

  it('gauges guardan el último valor instantáneo', () => {
    const registro = createMetricsRegistry();
    const gauge = registro.gauge('scheduler.tasks');
    gauge.set(3);
    gauge.set(7);
    const valor = registro.snapshot().find((m) => m.kind === 'gauge');
    expect(valor).toMatchObject({ kind: 'gauge', value: 7 });
  });

  it('duraciones agregan cantidad, media y percentiles por cubos', () => {
    const registro = createMetricsRegistry();
    const duracion = registro.duration('commands.duration', { command: 'ping' });
    for (const ms of [2, 8, 20, 120]) {
      duracion.observe(ms);
    }
    const histograma = registro.snapshot().find((m) => m.kind === 'duration' && m.name === 'commands.duration');
    expect(histograma).toMatchObject({ kind: 'duration', count: 4, min: 2, max: 120 });
    if (histograma?.kind === 'duration') {
      expect(histograma.mean).toBe(37.5);
      expect(histograma.p50).toBeGreaterThan(4);
      expect(histograma.p95).toBeGreaterThan(50);
    }
  });

  it('series distintas por etiquetas y misma serie con las mismas etiquetas', () => {
    const registro = createMetricsRegistry();
    registro.counter('limits.rejections', { kind: 'cooldown', source: 'command' }).increment();
    registro.counter('limits.rejections', { kind: 'cooldown', source: 'command' }).increment();
    registro.counter('limits.rejections', { kind: 'rate-limit', source: 'command' }).increment();
    expect(registro.size).toBe(2);
  });

  it('rechaza nombres y etiquetas fuera del patrón (cardinalidad acotada)', () => {
    const registro = createMetricsRegistry();
    expect(() => registro.counter('Mal Nombre')).toThrow(MetricsNameError);
    expect(() => registry_con_etiqueta_usuario(registro)).toThrow(MetricsLabelError);
  });

  it('el límite de series dispara el error de cardinalidad', () => {
    const registro = createMetricsRegistry({ maxSeries: 2 });
    registro.counter('a.uno');
    registro.counter('a.dos');
    expect(() => registro.counter('a.tres')).toThrow(MetricsCardinalityError);
  });

  it('snapshotDePrefijo devuelve solo las series del prefijo (aislamiento por módulo)', () => {
    const registro = createMetricsRegistry();
    registro.counter('module.example-hello.pulsos').increment();
    registro.counter('module.example-events.pulsos').increment();
    registro.counter('commands.executed').increment();
    const propias = registro.snapshotDePrefijo('module.example-hello.');
    expect(propias).toHaveLength(1);
    expect(propias[0]?.name).toBe('module.example-hello.pulsos');
  });

  it('registros distintos no comparten series (aislamiento entre bots)', () => {
    const a = createMetricsRegistry();
    const b = createMetricsRegistry();
    a.counter('commands.executed').increment();
    expect(a.size).toBe(1);
    expect(b.size).toBe(0);
  });
});

function registry_con_etiqueta_usuario(registro: ReturnType<typeof createMetricsRegistry>): void {
  // Ids de usuario individuales: cardinalidad ilimitada, rechazada por patrón.
  registro.counter('commands.executed', { user: '345987123456789012' });
}
