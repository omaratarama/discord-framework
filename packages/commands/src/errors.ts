/** Error al registrar un comando inválido o duplicado. */
export class CommandRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandRegistrationError';
  }
}

/** Error cuando un subcomando declarado en los datos no tiene ejecutor. */
export class UnknownSubcommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnknownSubcommandError';
  }
}
