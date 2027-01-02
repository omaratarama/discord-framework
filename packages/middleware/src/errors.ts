/** Error al registrar middleware duplicado o inválido en una cadena. */
export class MiddlewareDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MiddlewareDefinitionError';
  }
}
