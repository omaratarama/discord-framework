import type { Counter, DurationObserver, Gauge, DurationSnapshot } from './types';

/** Cubos (límites superiores, en ms) del histograma de duraciones. */
const CUBOS: readonly number[] = [1, 5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000];

/** Contador acumulativo de una serie. */
export class CounterSerie implements Counter {
  private valor = 0;

  increment(by = 1): void {
    this.valor += by;
  }

  snapshot(): number {
    return this.valor;
  }
}

/** Valor instantáneo de una serie. */
export class GaugeSerie implements Gauge {
  private valor = 0;

  set(value: number): void {
    this.valor = value;
  }

  snapshot(): number {
    return this.valor;
  }
}

/** Histograma de duraciones con cubos fijos y percentiles aproximados. */
export class DurationSerie implements DurationObserver {
  private cantidad = 0;
  private suma = 0;
  private minimo = Number.POSITIVE_INFINITY;
  private maximo = 0;
  private readonly cubos = new Array<number>(CUBOS.length + 1).fill(0);

  observe(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) {
      return;
    }
    this.cantidad += 1;
    this.suma += ms;
    this.minimo = Math.min(this.minimo, ms);
    this.maximo = Math.max(this.maximo, ms);
    const indice = CUBOS.findIndex((limite) => ms <= limite);
    const posicion = indice === -1 ? this.cubos.length - 1 : indice;
    this.cubos[posicion] = (this.cubos[posicion] ?? 0) + 1;
  }

  private percentil(p: number): number {
    if (this.cantidad === 0) {
      return 0;
    }
    const objetivo = Math.ceil((p / 100) * this.cantidad);
    let acumulado = 0;
    for (let i = 0; i < this.cubos.length; i += 1) {
      acumulado += this.cubos[i] ?? 0;
      if (acumulado >= objetivo) {
        return i < CUBOS.length ? (CUBOS[i] ?? this.maximo) : this.maximo;
      }
    }
    return this.maximo;
  }

  snapshot(name: string, labels: Readonly<Record<string, string>>): DurationSnapshot {
    return {
      kind: 'duration',
      name,
      labels,
      count: this.cantidad,
      sum: this.suma,
      min: this.cantidad > 0 ? this.minimo : 0,
      max: this.maximo,
      mean: this.cantidad > 0 ? this.suma / this.cantidad : 0,
      p50: this.percentil(50),
      p95: this.percentil(95),
      p99: this.percentil(99),
    };
  }
}
