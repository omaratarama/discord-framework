/** Error al registrar un listener de evento inválido o duplicado. */
export class EventRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EventRegistrationError';
  }
}
