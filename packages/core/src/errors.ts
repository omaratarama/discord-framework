/** Error producido durante el arranque o la detención de un bot. */
export class BotStartupError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BotStartupError';
  }
}
