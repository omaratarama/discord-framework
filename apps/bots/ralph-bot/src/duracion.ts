import { formatarDuracion } from '@framework/core';

const UNIDADES: Readonly<Record<string, number>> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
const PATRON_DURACION = /^(\d{1,5})(s|m|h|d)$/;

/** Duración máxima de un timeout de Discord: 28 días. */
export const MAXIMO_TIMEOUT_MS = 28 * 86_400_000;

/**
 * Analiza una duración de texto ("30s", "10m", "2h", "7d") a milisegundos.
 * Devuelve null con formato inválido o valor fuera de límites.
 */
export function parsearDuracion(texto: string): number | null {
  const coincidencia = PATRON_DURACION.exec(texto.trim().toLowerCase());
  if (coincidencia === null) {
    return null;
  }
  const cantidad = Number(coincidencia[1]);
  const unidad = UNIDADES[coincidencia[2] ?? ''] ?? 0;
  if (!Number.isFinite(cantidad) || cantidad < 1 || unidad === 0) {
    return null;
  }
  return cantidad * unidad;
}

/** Duración legible para mensajes e informes (reutiliza la del framework). */
export function duracionLegible(ms: number): string {
  return formatarDuracion(ms);
}

/** Valida un límite de purga de mensajes por lote (1–100 por llamada API). */
export function validarCantidadPurga(cantidad: number): boolean {
  return Number.isInteger(cantidad) && cantidad >= 1 && cantidad <= 100;
}
