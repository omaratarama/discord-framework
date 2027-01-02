/**
 * Almacenamiento de límites: todas las operaciones son atómicas por sí mismas
 * (comprobar y consumir ocurren en un solo paso), de modo que peticiones
 * concurrentes no pueden superar el límite por condición de carrera.
 */
export interface LimitsStorage {
  /** Consume un cooldown: devuelve el restante (>0 = ya activo) o 0 si se consumió ahora. */
  consumeCooldown(key: string, durationMs: number): Promise<number>;
  /** Consulta el tiempo restante sin consumir. */
  peekCooldown(key: string): Promise<number>;
  /** Elimina un cooldown; devuelve si existía. */
  clearCooldown(key: string): Promise<boolean>;
  /** Consume en ventana fija: incrementa y devuelve (conteo, ms hasta reinicio). */
  consumeWindow(key: string, windowMs: number): Promise<{ readonly count: number; readonly resetMs: number }>;
  /** Consume una ficha del cubo: (permitido, ms de espera, fichas restantes). */
  consumeToken(key: string, capacity: number, tokensPerMs: number, now: number, ttlMs: number): Promise<{ readonly allowed: boolean; readonly waitMs: number; readonly tokens: number }>;
  /** Limpieza de registros expirados; devuelve cuántos se retiraron. */
  clearExpired(): Promise<number>;
  /** Libera recursos propios del almacenamiento. */
  stop(): Promise<void>;
}

export interface MemoryStorageOptions {
  /** Espacio de nombres por bot (p. ej. 'bot-principal:limits:'). */
  readonly namespace: string;
  /** Reloj inyectable para pruebas deterministas. */
  readonly now?: () => number;
}

const reloj = (): number => Date.now();

interface Ventana {
  start: number;
  windowMs: number;
  count: number;
}

interface Cubo {
  tokens: number;
  last: number;
}

/** Almacenamiento en memoria: atómico por diseño (cálculo síncrono en el hilo). */
export class MemoryLimitsStorage implements LimitsStorage {
  private readonly prefijo: string;
  private readonly ahora: () => number;
  private readonly cooldowns = new Map<string, number>();
  private readonly ventanas = new Map<string, Ventana>();
  private readonly cubos = new Map<string, Cubo>();

  constructor(options: MemoryStorageOptions) {
    this.prefijo = options.namespace.endsWith(':') ? options.namespace : `${options.namespace}:`;
    this.ahora = options.now ?? reloj;
  }

  private clave(key: string): string {
    return `${this.prefijo}${key}`;
  }

  async consumeCooldown(key: string, durationMs: number): Promise<number> {
    const ahora = this.ahora();
    const clave = this.clave(key);
    const expira = this.cooldowns.get(clave);
    if (expira !== undefined && expira > ahora) {
      return expira - ahora;
    }
    this.cooldowns.set(clave, ahora + durationMs);
    return 0;
  }

  async peekCooldown(key: string): Promise<number> {
    const expira = this.cooldowns.get(this.clave(key));
    if (expira === undefined) {
      return 0;
    }
    return Math.max(0, expira - this.ahora());
  }

  async clearCooldown(key: string): Promise<boolean> {
    const clave = this.clave(key);
    const existia =
      this.cooldowns.has(clave) || this.ventanas.has(clave) || this.cubos.has(clave);
    this.cooldowns.delete(clave);
    this.ventanas.delete(clave);
    this.cubos.delete(clave);
    return existia;
  }

  async consumeWindow(key: string, windowMs: number): Promise<{ count: number; resetMs: number }> {
    const ahora = this.ahora();
    const clave = this.clave(key);
    let ventana = this.ventanas.get(clave);
    if (ventana === undefined || ventana.start + ventana.windowMs <= ahora) {
      ventana = { start: ahora, windowMs, count: 0 };
      this.ventanas.set(clave, ventana);
    }
    ventana.count += 1;
    return { count: ventana.count, resetMs: Math.max(0, ventana.start + ventana.windowMs - ahora) };
  }

  async consumeToken(
    key: string,
    capacity: number,
    tokensPerMs: number,
    now: number,
  ): Promise<{ allowed: boolean; waitMs: number; tokens: number }> {
    const clave = this.clave(key);
    let cubo = this.cubos.get(clave);
    if (cubo === undefined) {
      cubo = { tokens: capacity, last: now };
      this.cubos.set(clave, cubo);
    } else {
      const transcurrido = Math.max(0, now - cubo.last);
      cubo.tokens = Math.min(capacity, cubo.tokens + transcurrido * tokensPerMs);
    }
    if (cubo.tokens >= 1) {
      cubo.tokens -= 1;
      cubo.last = now;
      return { allowed: true, waitMs: 0, tokens: cubo.tokens };
    }
    const espera = Math.ceil((1 - cubo.tokens) / tokensPerMs);
    cubo.last = now;
    return { allowed: false, waitMs: espera, tokens: cubo.tokens };
  }

  async clearExpired(): Promise<number> {
    const ahora = this.ahora();
    let retirados = 0;
    for (const [clave, expira] of this.cooldowns) {
      if (expira <= ahora) {
        this.cooldowns.delete(clave);
        retirados += 1;
      }
    }
    // Ventanas vencidas: la siguiente petición las reinicia de todos modos,
    // retirarlas aquí evita que el mapa crezca sin límite con claves ocasionales.
    for (const [clave, ventana] of this.ventanas) {
      if (ventana.start + ventana.windowMs <= ahora) {
        this.ventanas.delete(clave);
        retirados += 1;
      }
    }
    return retirados;
  }

  async stop(): Promise<void> {
    this.cooldowns.clear();
    this.ventanas.clear();
    this.cubos.clear();
  }
}

/** Crea el almacenamiento en memoria con espacio de nombres por bot. */
export function createMemoryLimitsStorage(options: MemoryStorageOptions): LimitsStorage {
  return new MemoryLimitsStorage(options);
}
