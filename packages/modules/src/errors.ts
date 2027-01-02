/** Error al registrar un módulo inválido o duplicado. */
export class ModuleRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModuleRegistrationError';
  }
}

/** Error del resolvedor de dependencias: ausente, ciclo o versión incompatible. */
export class ModuleDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModuleDependencyError';
  }
}

/** Error de inicialización o apagado de un módulo; la causa original se conserva. */
export class ModuleLifecycleError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ModuleLifecycleError';
  }
}

/** Servicio solicitado que no está registrado. */
export class ServiceNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceNotFoundError';
  }
}

/** Acceso a un servicio sin la dependencia declarada correspondiente. */
export class ServiceAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceAccessError';
  }
}
