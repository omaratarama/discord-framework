/** Patrón de nombres de campo considerados sensibles. */
const CAMPOS_SENSIBLES = /(token|secret|password|passwd|credential|authorization|cookie|api[-_]?key|session)/i;

/** Sustitución visible de valores redactados. */
export const VALOR_REDACTADO = '[redactado]';

const URL_CON_CREDENCIALES = /^([a-z][a-z0-9+.-]*:\/\/)([^:\s/]*):([^@/\s]+)@(.*)$/i;
const MAXIMA_PROFUNDIDAD = 4;

function enmascararTexto(valor: string): string {
  if (valor.length < 8) {
    return valor;
  }
  const coincidencia = URL_CON_CREDENCIALES.exec(valor);
  if (coincidencia !== null) {
    return `${coincidencia[1]}${coincidencia[2]}:***@${coincidencia[4]}`;
  }
  // Tokens típicos de Discord y contraseñas largas opacas.
  if (/^[A-Za-z0-9_-]{24,}$/.test(valor) || /^[A-Fa-f0-9]{32,}$/.test(valor)) {
    return `${valor.slice(0, 4)}…${VALOR_REDACTADO}`;
  }
  return valor;
}

/**
 * Enmascara valores de campos sensibles y credenciales embebidas en URLs de
 * cualquier objeto de datos de registro. No muta el original. La profundidad
 * está limitada para no reventar con estructuras circulares.
 */
export function maskSecrets<T>(valor: T): T {
  return enmascarar(valor, 0) as T;
}

function enmascarar(valor: unknown, profundidad: number): unknown {
  if (profundidad >= MAXIMA_PROFUNDIDAD) {
    return '[profundidad máxima]';
  }
  if (typeof valor === 'string') {
    return enmascararTexto(valor);
  }
  if (Array.isArray(valor)) {
    return valor.slice(0, 32).map((elemento) => enmascarar(elemento, profundidad + 1));
  }
  if (valor instanceof Error) {
    return { name: valor.name, message: enmascararTexto(valor.message) };
  }
  if (typeof valor === 'object' && valor !== null) {
    const salida: Record<string, unknown> = {};
    for (const [clave, contenido] of Object.entries(valor as Record<string, unknown>).slice(0, 64)) {
      salida[clave] = CAMPOS_SENSIBLES.test(clave)
        ? VALOR_REDACTADO
        : enmascarar(contenido, profundidad + 1);
    }
    return salida;
  }
  return valor;
}

/**
 * Serializa un error para registro estructurado: nombre, mensaje, traza breve
 * y la cadena de causas (limitada) sin perder el mensaje original.
 */
export function errorToLogData(error: unknown): Record<string, unknown> {
  const salida: Record<string, unknown> = {
    name: error instanceof Error ? error.name : typeof error,
    message: error instanceof Error ? error.message : String(error),
  };
  if (error instanceof Error) {
    if (error.stack !== undefined) {
      salida.stack = error.stack.split('\n').slice(0, 4).join('\n');
    }
    const causa = (error as { cause?: unknown }).cause;
    if (causa !== undefined) {
      salida.cause = errorToLogData(causa);
    }
  }
  return salida;
}
