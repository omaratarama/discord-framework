/**
 * Contratos de ciclo de vida compartidos por todos los servicios del framework.
 * Los paquetes (base de datos, caché, Discord) implementan estas interfaces y el
 * núcleo las orquesta sin conocer sus detalles internos.
 */

/** Resultado de una comprobación de salud de un servicio. */
export interface HealthReport {
  readonly healthy: boolean;
  /** Detalle legible del estado; no debe contener secretos. */
  readonly detail?: string;
}

/**
 * Servicio con ciclo de vida gestionado por el núcleo del framework.
 * `start` y `stop` son obligatorios; `health` es opcional.
 */
export interface ServiceLifecycle {
  start(): Promise<void>;
  stop(): Promise<void>;
  health?(): Promise<HealthReport>;
}
