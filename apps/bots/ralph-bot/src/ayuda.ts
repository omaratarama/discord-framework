import type { NivelRalph } from './tipos';

/** Entrada de ayuda co-locada con cada comando (única fuente de verdad). */
export interface EntradaAyuda {
  readonly categoria: 'Moderación' | 'Configuración' | 'Información';
  readonly sintaxis: string;
  readonly resumen: string;
  readonly nivelMinimo: 'ayudante' | 'moderador' | 'admin' | 'todos';
  readonly ejemplos: readonly string[];
  readonly restricciones: readonly string[];
  readonly errores: readonly string[];
}

const ORDEN_NIVEL: Record<string, number> = { todos: 0, ninguno: 0, ayudante: 1, moderador: 2, admin: 3 };

function orden(nivel: string): number {
  return ORDEN_NIVEL[nivel] ?? -1;
}

/** ¿Puede este nivel ver la entrada de ayuda? */
export function nivelSuficiente(nivelUsuario: NivelRalph | 'ninguno', minimo: EntradaAyuda['nivelMinimo']): boolean {
  return orden(nivelUsuario) >= orden(minimo);
}

export const NIVEL_LEGIBLE: Record<NivelRalph | 'ninguno', string> = {
  admin: 'Administrador de Ralph',
  moderador: 'Moderador',
  ayudante: 'Ayudante',
  ninguno: 'sin rol de Ralph',
};
