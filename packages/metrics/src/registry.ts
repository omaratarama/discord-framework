import { MetricsCardinalityError, MetricsLabelError, MetricsNameError } from './errors';
import { CounterSerie, DurationSerie, GaugeSerie } from './series';
import type {
  Counter,
  DurationObserver,
  Gauge,
  MetricLabels,
  MetricSnapshot,
  MetricsRegistryOptions,
} from './types';

const PATRON_NOMBRE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;
const PATRON_VALOR = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const MAXIMO_SERIES_POR_DEFECTO = 2_000;

interface Serie {
  readonly tipo: 'counter' | 'gauge' | 'duration';
  readonly counter?: CounterSerie;
  readonly gauge?: GaugeSerie;
  readonly duration?: DurationSerie;
  readonly name: string;
  readonly labels: MetricLabels;
}

/**
 * Registro de métricas en memoria por bot: contadores, gauges y duraciones con
 * etiquetas acotadas (valores tipo slug, límite de series) para evitar
 * cardinalidades sin control (p. ej. ids de usuario individuales). La
 * snapshot es consultable desde el propio framework para futuras
 * integraciones externas.
 */
export class MetricsRegistry {
  private readonly series = new Map<string, Serie>();
  private readonly maxSeries: number;

  constructor(options: MetricsRegistryOptions = {}) {
    this.maxSeries = options.maxSeries ?? MAXIMO_SERIES_POR_DEFECTO;
  }

  get size(): number {
    return this.series.size;
  }

  counter(name: string, labels: MetricLabels = {}): Counter {
    return this.serie('counter', name, labels).counter!;
  }

  gauge(name: string, labels: MetricLabels = {}): Gauge {
    return this.serie('gauge', name, labels).gauge!;
  }

  duration(name: string, labels: MetricLabels = {}): DurationObserver {
    return this.serie('duration', name, labels).duration!;
  }

  /** Snapshot completa del registro (contadores, gauges y duraciones). */
  snapshot(): readonly MetricSnapshot[] {
    const salida: MetricSnapshot[] = [];
    for (const serie of this.series.values()) {
      if (serie.tipo === 'counter' && serie.counter !== undefined) {
        salida.push({ kind: 'counter', name: serie.name, labels: serie.labels, value: serie.counter.snapshot() });
      } else if (serie.tipo === 'gauge' && serie.gauge !== undefined) {
        salida.push({ kind: 'gauge', name: serie.name, labels: serie.labels, value: serie.gauge.snapshot() });
      } else if (serie.tipo === 'duration' && serie.duration !== undefined) {
        salida.push(serie.duration.snapshot(serie.name, serie.labels));
      }
    }
    return salida;
  }

  /** Series de un prefijo de nombre (p. ej. las de un módulo). */
  snapshotDePrefijo(prefijo: string): readonly MetricSnapshot[] {
    return this.snapshot().filter((metrica) => metrica.name.startsWith(prefijo));
  }

  private serie(tipo: 'counter' | 'gauge' | 'duration', name: string, labels: MetricLabels): Serie {
    this.validar(name, labels);
    const clave = `${tipo}:${name}|${this.claveDe(labels)}`;
    const existente = this.series.get(clave);
    if (existente !== undefined) {
      return existente;
    }
    if (this.series.size >= this.maxSeries) {
      throw new MetricsCardinalityError(
        `El registro de métricas alcanzó el límite de ${this.maxSeries} series; revisa las etiquetas de '${name}'.`,
      );
    }
    const serie: Serie = {
      tipo,
      name,
      labels,
      ...(tipo === 'counter' ? { counter: new CounterSerie() } : {}),
      ...(tipo === 'gauge' ? { gauge: new GaugeSerie() } : {}),
      ...(tipo === 'duration' ? { duration: new DurationSerie() } : {}),
    };
    this.series.set(clave, serie);
    return serie;
  }

  private claveDe(labels: MetricLabels): string {
    return Object.keys(labels)
      .sort()
      .map((clave) => `${clave}=${labels[clave]}`)
      .join(',');
  }

  private validar(name: string, labels: MetricLabels): void {
    if (!PATRON_NOMBRE.test(name)) {
      throw new MetricsNameError(
        `El nombre de métrica '${name}' debe ser un slug con puntos ('commands.executed').`,
      );
    }
    for (const [clave, valor] of Object.entries(labels)) {
      if (!PATRON_VALOR.test(clave) || !PATRON_VALOR.test(valor)) {
        throw new MetricsLabelError(
          `La etiqueta '${clave}' de '${name}' tiene claves/valores fuera del patrón slug (máx. 64 caracteres): evita ids con cardinalidad ilimitada.`,
        );
      }
      // Los ids de Discord (snowflakes, dígitos largos) revientan la cardinalidad:
      // nunca se aceptan como valor de etiqueta.
      if (/^\d{10,}$/.test(valor)) {
        throw new MetricsLabelError(
          `El valor de etiqueta '${valor}' parece un id individual: usa etiquetas acotadas (comando, tipo, resultado), no ids por usuario.`,
        );
      }
    }
  }
}

/** Crea un registro de métricas aislado (una instancia por bot). */
export function createMetricsRegistry(options: MetricsRegistryOptions = {}): MetricsRegistry {
  return new MetricsRegistry(options);
}
