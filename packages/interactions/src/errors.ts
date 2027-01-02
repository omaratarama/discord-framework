/**
 * Error de estado de una interacción: respuesta duplicada, operación inválida
 * para el tipo de interacción o secuencia incorrecta (p. ej. editReply sin
 * responder antes).
 */
export class InteractionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InteractionStateError';
  }
}

/** Error al registrar un handler de interacción duplicado o inválido. */
export class InteractionRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InteractionRegistrationError';
  }
}
