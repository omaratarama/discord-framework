/** Identificador personalizado descompuesto según la estrategia del framework. */
export interface ParsedCustomId {
  readonly namespace: string;
  readonly name: string;
  readonly version: string;
  /** Argumentos posicionales incrustados tras la versión. */
  readonly args: readonly string[];
}

/** Longitud máxima admitida por Discord para un customId. */
const LONGITUD_MAXIMA = 100;

const PATRON_SLUG = /^[a-z0-9][a-z0-9-]*$/;
const PATRON_VERSION = /^v\d+$/;

/**
 * Estrategia de identificación: `namespace:nombre:vN[:arg...]`.
 * El namespace aísla funcionalidades, la versión permite evolucionar
 * identificadores sin colisionar con componentes antiguos aún en circulación.
 */
export class CustomIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CustomIdError';
  }
}

export interface CustomIdInput {
  readonly namespace: string;
  readonly name: string;
  readonly version?: string;
  readonly args?: readonly string[];
}

/** Construye un customId con el formato `namespace:nombre:vN[:arg...]`. */
export function buildCustomId(input: CustomIdInput): string {
  const namespace = input.namespace.trim().toLowerCase();
  const name = input.name.trim().toLowerCase();
  const version = input.version?.trim().toLowerCase() ?? 'v1';

  if (!PATRON_SLUG.test(namespace)) {
    throw new CustomIdError(`El namespace '${input.namespace}' debe ser un slug en minúsculas.`);
  }
  if (!PATRON_SLUG.test(name)) {
    throw new CustomIdError(`El nombre '${input.name}' debe ser un slug en minúsculas.`);
  }
  if (!PATRON_VERSION.test(version)) {
    throw new CustomIdError(`La versión '${input.version}' debe tener el formato 'vN' (p. ej. 'v1').`);
  }
  for (const arg of input.args ?? []) {
    if (arg.includes(':')) {
      throw new CustomIdError(`Los argumentos no pueden contener ':' (recibido '${arg}').`);
    }
  }

  const partes = [namespace, name, version, ...(input.args ?? [])];
  const id = partes.join(':');
  if (id.length > LONGITUD_MAXIMA) {
    throw new CustomIdError(`El customId resultante supera ${LONGITUD_MAXIMA} caracteres (${id.length}).`);
  }
  return id;
}

/** Descompone un customId; devuelve `null` si no sigue el formato del framework. */
export function parseCustomId(raw: string): ParsedCustomId | null {
  const partes = raw.split(':');
  if (partes.length < 3) {
    return null;
  }
  const [namespace, name, version, ...args] = partes;
  if (
    namespace === undefined ||
    name === undefined ||
    version === undefined ||
    !PATRON_SLUG.test(namespace) ||
    !PATRON_SLUG.test(name) ||
    !PATRON_VERSION.test(version)
  ) {
    return null;
  }
  return { namespace, name, version, args };
}
