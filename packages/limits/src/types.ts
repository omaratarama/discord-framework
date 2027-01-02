/** Alcance de una política de límites. */
export type LimitScope = 'user' | 'guild' | 'command' | 'global' | 'custom';

/** Comportamiento ante fallos del almacenamiento. */
export type StorageFailureAction = 'allow' | 'deny';

/** Identificadores de la acción que consume un límite. */
export interface ActionDescriptor {
  /** Nombre del comando o customId registrado de la interacción. */
  readonly commandName: string;
  readonly userId: string | null;
  readonly guildId?: string | null;
}

/** Política de cooldown: intervalo de espera impuesto tras un uso. */
export interface CooldownPolicy {
  /** Duración del cooldown, en ms (mayor que 0). */
  readonly duration: number;
  /** Alcance de la clave; por defecto 'user'. */
  readonly scope?: LimitScope;
  /** Clave explícita; obligatoria con alcance 'custom' y opcional con 'global'. */
  readonly key?: string;
  /** Mensaje de rechazo configurable (admite '{tiempo}' como marcador). */
  readonly message?: string;
}

export interface CooldownResult {
  readonly allowed: boolean;
  /** Tiempo restante del cooldown activo, en ms (0 si no hay). */
  readonly remainingMs: number;
  /** El almacenamiento falló y se aplicó la política configurada. */
  readonly degraded: boolean;
}

/** Algoritmo de limitación de frecuencia. */
export type RateLimitAlgorithm = 'fixed-window' | 'token-bucket';

/** Política de rate limiting: frecuencia máxima dentro de una ventana. */
export interface RateLimitPolicy {
  /** Máximo de usos permitidos dentro de la ventana. */
  readonly limit: number;
  /** Tamaño de la ventana, en ms (mayor que 0). */
  readonly windowMs: number;
  /** Algoritmo; por defecto 'fixed-window'. */
  readonly algorithm?: RateLimitAlgorithm;
  /** Capacidad de ráfaga del cubo de fichas; por defecto igual a 'limit'. */
  readonly burst?: number;
  readonly scope?: LimitScope;
  readonly key?: string;
  readonly message?: string;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  /** Usos restantes en la ventana actual. */
  readonly remaining: number;
  /** Ms hasta que se libere capacidad. */
  readonly resetMs: number;
  readonly degraded: boolean;
}

/** Resultado combinado de una comprobación de límites. */
export interface LimitCheck {
  readonly kind: 'cooldown' | 'rate-limit';
  readonly cooldown: CooldownResult | undefined;
  readonly rateLimit: RateLimitResult | undefined;
}
