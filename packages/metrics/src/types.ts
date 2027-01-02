/** Etiquetas de una serie: valores acotados por construcción (ver registry). */
export type MetricLabels = Readonly<Record<string, string>>;

/** Contador acumulativo (p. ej. 'commands.executed'). */
export interface Counter {
  increment(by?: number): void;
}

/** Gauge: valor instantáneo (p. ej. 'scheduler.tasks' activas). */
export interface Gauge {
  set(value: number): void;
}

/** Observador de duraciones (histograma de cubos fijos). */
export interface DurationObserver {
  observe(ms: number): void;
}

export interface CounterSnapshot {
  readonly kind: 'counter';
  readonly name: string;
  readonly labels: MetricLabels;
  readonly value: number;
}

export interface GaugeSnapshot {
  readonly kind: 'gauge';
  readonly name: string;
  readonly labels: MetricLabels;
  readonly value: number;
}

export interface DurationSnapshot {
  readonly kind: 'duration';
  readonly name: string;
  readonly labels: MetricLabels;
  readonly count: number;
  readonly sum: number;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

export type MetricSnapshot = CounterSnapshot | GaugeSnapshot | DurationSnapshot;

export interface MetricsRegistryOptions {
  /** Límite de series distintas (evita explosión de cardinalidad). Por defecto 2000. */
  readonly maxSeries?: number;
}
