/** Error al registrar un rol o permiso inválido o duplicado. */
export class PermissionRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionRegistrationError';
  }
}
