import { readFileSync } from 'node:fs';

/** Error de sintaxis en un archivo .env. */
export class EnvFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvFileError';
  }
}

/** Resultado de leer un archivo .env. */
export interface EnvFileContents {
  /** Indica si el archivo existe. */
  readonly found: boolean;
  /** Variables parseadas del archivo. */
  readonly values: Readonly<Record<string, string>>;
}

/** Elimina las comillas que envuelven un valor. */
function unquote(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/** Parsea el contenido de un archivo .env y devuelve las asignaciones CLAVE=VALOR. */
export function parseEnvContent(content: string): Record<string, string> {
  const values: Record<string, string> = {};
  const withoutBom = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const lines = withoutBom.split(/\r?\n/);

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      return;
    }
    const assignment = line.startsWith('export ') ? line.slice('export '.length) : line;
    const equalsIndex = assignment.indexOf('=');
    if (equalsIndex <= 0) {
      throw new EnvFileError(`Línea ${index + 1}: se esperaba una asignación CLAVE=VALOR.`);
    }
    const key = assignment.slice(0, equalsIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new EnvFileError(`Línea ${index + 1}: nombre de variable inválido ('${key}').`);
    }
    values[key] = unquote(assignment.slice(equalsIndex + 1).trim());
  });
  return values;
}

/**
 * Lee el archivo .env indicado sin modificar el entorno del proceso.
 * Si el archivo no existe devuelve `found: false`.
 */
export function readEnvFile(path: string): EnvFileContents {
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { found: false, values: {} };
    }
    throw error;
  }
  return { found: true, values: parseEnvContent(content) };
}

/**
 * Aplica variables sobre un objeto de entorno (por defecto `process.env`)
 * sin sobrescribir valores ya definidos. Devuelve la cantidad aplicada.
 */
export function applyEnvVars(
  values: Readonly<Record<string, string>>,
  target: Record<string, string | undefined> = process.env,
): number {
  let applied = 0;
  for (const [key, value] of Object.entries(values)) {
    if (target[key] === undefined) {
      target[key] = value;
      applied += 1;
    }
  }
  return applied;
}
