import { Cron } from 'croner';
import { SchedulerConfigError } from './errors';

/**
 * Envoltorio de cron sobre croner (mantenida activamente, sin dependencias
 * propias, compilación dual ESM/CJS y soporte de zonas horarias IANA con
 * manejo de cambios de horario). Este módulo es el único punto de contacto
 * con la librería: sustituirla no cambia la API del planificador.
 */
export function validarCron(expresion: string): boolean {
  try {
    new Cron(expresion, { paused: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Siguiente ejecución de la expresión cron a partir de 'desde' en la zona
 * horaria indicada. Devuelve null si la expresión no volverá a coincidir.
 */
export function siguienteEjecucion(expresion: string, timezone: string, desde: Date): Date | null {
  try {
    const cron = new Cron(expresion, { paused: true, timezone });
    return cron.nextRun(desde);
  } catch (error) {
    throw new SchedulerConfigError(
      `La expresión cron '${expresion}' no es válida (zona horaria '${timezone}'): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
