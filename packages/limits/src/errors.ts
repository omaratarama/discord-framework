/** Error base del paquete de límites. */
export class LimitsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LimitsError';
  }
}

/** Política de límites mal configurada (duración/limites no positivos, alcances sin clave...). */
export class LimitsConfigError extends LimitsError {
  constructor(message: string) {
    super(message);
    this.name = 'LimitsConfigError';
  }
}

/** El almacenamiento falló (Redis inaccesible, script rechazado...). */
export class LimitsStorageError extends LimitsError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'LimitsStorageError';
    if (options !== undefined && options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}
