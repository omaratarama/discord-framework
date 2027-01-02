/**
 * Tipos y validación de la configuración de protección de Ralph (Fase 2).
 * Todos los sistemas son OPT-IN por servidor: la configuración ausente,
 * vacía o ilegible equivale a todos desactivados (fail-safe).
 */

export type Severidad = 'baja' | 'media' | 'alta' | 'critica';
export type EstadoAlerta = 'pendiente' | 'en_revision' | 'resuelta' | 'descartada' | 'falso_positivo';
export type AccionAutomatica = 'ninguna' | 'eliminar' | 'advertir' | 'timeout';
export type SistemaProteccion = 'antispam' | 'menciones' | 'filtros' | 'antiraid' | 'emergencia';
export type DetectorProteccion = 'antispam' | 'menciones' | 'filtros' | 'antiraid';
export type Sensibilidad = 'baja' | 'media' | 'alta';

const MAXIMO_TIMEOUT_MS = 28 * 86_400_000;

export interface ConfigAntispam {
  readonly enabled: boolean;
  /** Máximo de mensajes tolerados dentro de la ventana. */
  readonly maxMensajes: number;
  /** Ventana de observación del flood. */
  readonly ventanaMs: number;
  /** Mensajes repetidos (similitud ≥ umbral) que disparan la detección. */
  readonly umbralRepeticion: number;
  /** Similitud (0.5–1) para considerar dos mensajes «prácticamente idénticos». */
  readonly umbralSimilitud: number;
  /** Mismo contenido publicado en ≥ N canales distintos (0 = desactivado). */
  readonly canalesDistintos: number;
  readonly accion: AccionAutomatica;
  readonly timeoutMs: number;
}

export interface ConfigMenciones {
  readonly enabled: boolean;
  /** Menciones de usuario toleradas por mensaje. */
  readonly maxPorMensaje: number;
  /** Menciones repetidas al mismo usuario dentro de la ventana. */
  readonly maxRepetidas: number;
  /** Sancionar el uso de @everyone / @here. */
  readonly bloquearEveryone: boolean;
  readonly accion: AccionAutomatica;
  readonly timeoutMs: number;
}

export interface ConfigFiltros {
  readonly enabled: boolean;
  /** Palabras prohibidas (coincidencia normalizada por palabra suelta). */
  readonly palabras: readonly string[];
  /** Expresiones prohibidas (subcadena normalizada). */
  readonly frases: readonly string[];
  readonly dominiosBloqueados: readonly string[];
  /** Dominios que nunca se filtran aunque bloquearEnlaces esté activo. */
  readonly enlacesPermitidos: readonly string[];
  /** Códigos de invitación permitidos (los demás se bloquean). */
  readonly invitacionesPermitidas: readonly string[];
  /** Expresiones regulares de los administradores (≤120 caracteres). */
  readonly patrones: readonly string[];
  readonly bloquearEnlaces: boolean;
  readonly bloquearInvitaciones: boolean;
  readonly accion: AccionAutomatica;
  readonly timeoutMs: number;
}

export interface ConfigAntiraid {
  readonly enabled: boolean;
  /** Incorporaciones dentro de la ventana que disparan la detección. */
  readonly umbral: number;
  readonly ventanaMs: number;
  readonly sensibilidad: Sensibilidad;
  /** Antigüedad máxima (días) para considerar una cuenta «recién creada». */
  readonly cuentasNuevasDias: number;
  /** Proporción (0–1) de cuentas nuevas entre las incorporaciones. */
  readonly proporcionCuentasNuevas: number;
  /** Activar el modo de emergencia automáticamente al detectar raid. */
  readonly autoEmergencia: boolean;
}

export interface ConfigEmergencia {
  /** Subir el nivel de verificación del servidor durante la emergencia. */
  readonly subirVerificacion: boolean;
  /** Medida severa (opt-in explícito): expulsar incorporaciones durante emergencia. */
  readonly expulsarNuevas: boolean;
}

export interface ConfigProteccion {
  readonly antispam: ConfigAntispam;
  readonly menciones: ConfigMenciones;
  readonly filtros: ConfigFiltros;
  readonly antiraid: ConfigAntiraid;
  readonly emergencia: ConfigEmergencia;
  /** Enfriamiento por usuario+detector para no duplicar alertas/sanciones. */
  readonly enfriamientoAlertasMs: number;
}

/** Configuración con todos los sistemas desactivados (fail-safe por defecto). */
export const PROTECCION_DESACTIVADA: ConfigProteccion = {
  antispam: {
    enabled: false, maxMensajes: 7, ventanaMs: 10_000, umbralRepeticion: 3, umbralSimilitud: 0.85,
    canalesDistintos: 3, accion: 'ninguna', timeoutMs: 600_000,
  },
  menciones: {
    enabled: false, maxPorMensaje: 5, maxRepetidas: 5, bloquearEveryone: false, accion: 'ninguna', timeoutMs: 600_000,
  },
  filtros: {
    enabled: false, palabras: [], frases: [], dominiosBloqueados: [], enlacesPermitidos: [],
    invitacionesPermitidas: [], patrones: [], bloquearEnlaces: false, bloquearInvitaciones: true,
    accion: 'ninguna', timeoutMs: 600_000,
  },
  antiraid: {
    enabled: false, umbral: 10, ventanaMs: 10_000, sensibilidad: 'media', cuentasNuevasDias: 7,
    proporcionCuentasNuevas: 0.6, autoEmergencia: false,
  },
  emergencia: { subirVerificacion: false, expulsarNuevas: false },
  enfriamientoAlertasMs: 30_000,
};

/** Configuración recomendada que ofrece el asistente /setup. */
export const PROTECCION_RECOMENDADA: ConfigProteccion = {
  antispam: {
    enabled: true, maxMensajes: 7, ventanaMs: 10_000, umbralRepeticion: 3, umbralSimilitud: 0.85,
    canalesDistintos: 3, accion: 'timeout', timeoutMs: 600_000,
  },
  menciones: {
    enabled: true, maxPorMensaje: 5, maxRepetidas: 5, bloquearEveryone: true, accion: 'eliminar', timeoutMs: 600_000,
  },
  filtros: {
    enabled: true, palabras: [], frases: [], dominiosBloqueados: [], enlacesPermitidos: [],
    invitacionesPermitidas: [], patrones: [], bloquearEnlaces: false, bloquearInvitaciones: true,
    accion: 'eliminar', timeoutMs: 600_000,
  },
  antiraid: {
    enabled: true, umbral: 10, ventanaMs: 10_000, sensibilidad: 'media', cuentasNuevasDias: 7,
    proporcionCuentasNuevas: 0.6, autoEmergencia: false,
  },
  emergencia: { subirVerificacion: false, expulsarNuevas: false },
  enfriamientoAlertasMs: 30_000,
};

const ACCIONES = new Set(['ninguna', 'eliminar', 'advertir', 'timeout']);
const SENSIBILIDADES = new Set(['baja', 'media', 'alta']);

function requerir(condicion: boolean, mensaje: string): void {
  if (!condicion) {
    throw new Error(mensaje);
  }
}

function entero(v: unknown, campo: string, minimo: number, maximo: number): number {
  requerir(typeof v === 'number' && Number.isInteger(v) && v >= minimo && v <= maximo, `${campo} debe ser un entero entre ${minimo} y ${maximo}.`);
  return v as number;
}

function decimal(v: unknown, campo: string, minimo: number, maximo: number): number {
  requerir(typeof v === 'number' && Number.isFinite(v) && v >= minimo && v <= maximo, `${campo} debe estar entre ${minimo} y ${maximo}.`);
  return v as number;
}

function booleano(v: unknown, campo: string): boolean {
  requerir(typeof v === 'boolean', `${campo} debe ser verdadero o falso.`);
  return v as boolean;
}

function lista(v: unknown, campo: string, maximoElementos: number, maximoCaracteres: number): string[] {
  requerir(Array.isArray(v), `${campo} debe ser una lista.`);
  const elementos = v as unknown[];
  requerir(elementos.length <= maximoElementos, `${campo} admite como máximo ${maximoElementos} elementos.`);
  for (const elemento of elementos) {
    requerir(typeof elemento === 'string' && elemento.trim() !== '' && elemento.length <= maximoCaracteres,
      `${campo}: cada valor debe ser texto de 1–${maximoCaracteres} caracteres.`);
  }
  return elementos.map((e) => (e as string).trim()).filter((e) => e !== '');
}

function accionDe(v: unknown, campo: string): AccionAutomatica {
  requerir(typeof v === 'string' && ACCIONES.has(v), `${campo} debe ser ninguna, eliminar, advertir o timeout.`);
  return v as AccionAutomatica;
}

function timeoutDe(v: unknown, campo: string): number {
  const ms = entero(v, campo, 1_000, MAXIMO_TIMEOUT_MS);
  return ms;
}

/** Copia mutable de la configuración desactivada (base de la validación). */
type Escribible<T> = { -readonly [K in keyof T]: T[K] };

function base(): Escribible<ConfigProteccion> {
  return structuredClone(PROTECCION_DESACTIVADA) as Escribible<ConfigProteccion>;
}

/**
 * Valida la configuración de protección cruda (JSON de la base o edición
 * desde Discord). Rechaza campos desconocidos y valores fuera de rango.
 */
export function validarProteccion(crudo: unknown, origen: string): ConfigProteccion {
  if (crudo === null || crudo === undefined) {
    return base();
  }
  requerir(typeof crudo === 'object' && !Array.isArray(crudo), `La configuración de protección (${origen}) debe ser un objeto.`);
  const raiz = crudo as Record<string, unknown>;
  const permitidas = new Set(['antispam', 'menciones', 'filtros', 'antiraid', 'emergencia', 'enfriamientoAlertasMs']);
  for (const clave of Object.keys(raiz)) {
    requerir(permitidas.has(clave), `Campo de protección desconocido (${origen}): '${clave}'.`);
  }
  const config = base();

  const spam = raiz['antispam'] as Record<string, unknown> | undefined;
  if (spam !== undefined) {
    const c = config.antispam;
    config.antispam = {
      enabled: spam['enabled'] !== undefined ? booleano(spam['enabled'], 'antispam.enabled') : c.enabled,
      maxMensajes: spam['maxMensajes'] !== undefined ? entero(spam['maxMensajes'], 'antispam.maxMensajes', 2, 50) : c.maxMensajes,
      ventanaMs: spam['ventanaMs'] !== undefined ? entero(spam['ventanaMs'], 'antispam.ventanaMs', 1_000, 60_000) : c.ventanaMs,
      umbralRepeticion: spam['umbralRepeticion'] !== undefined ? entero(spam['umbralRepeticion'], 'antispam.umbralRepeticion', 2, 20) : c.umbralRepeticion,
      umbralSimilitud: spam['umbralSimilitud'] !== undefined ? decimal(spam['umbralSimilitud'], 'antispam.umbralSimilitud', 0.5, 1) : c.umbralSimilitud,
      canalesDistintos: spam['canalesDistintos'] !== undefined ? entero(spam['canalesDistintos'], 'antispam.canalesDistintos', 0, 10) : c.canalesDistintos,
      accion: spam['accion'] !== undefined ? accionDe(spam['accion'], 'antispam.accion') : c.accion,
      timeoutMs: spam['timeoutMs'] !== undefined ? timeoutDe(spam['timeoutMs'], 'antispam.timeoutMs') : c.timeoutMs,
    };
  }

  const menciones = raiz['menciones'] as Record<string, unknown> | undefined;
  if (menciones !== undefined) {
    const c = config.menciones;
    config.menciones = {
      enabled: menciones['enabled'] !== undefined ? booleano(menciones['enabled'], 'menciones.enabled') : c.enabled,
      maxPorMensaje: menciones['maxPorMensaje'] !== undefined ? entero(menciones['maxPorMensaje'], 'menciones.maxPorMensaje', 2, 50) : c.maxPorMensaje,
      maxRepetidas: menciones['maxRepetidas'] !== undefined ? entero(menciones['maxRepetidas'], 'menciones.maxRepetidas', 2, 50) : c.maxRepetidas,
      bloquearEveryone: menciones['bloquearEveryone'] !== undefined ? booleano(menciones['bloquearEveryone'], 'menciones.bloquearEveryone') : c.bloquearEveryone,
      accion: menciones['accion'] !== undefined ? accionDe(menciones['accion'], 'menciones.accion') : c.accion,
      timeoutMs: menciones['timeoutMs'] !== undefined ? timeoutDe(menciones['timeoutMs'], 'menciones.timeoutMs') : c.timeoutMs,
    };
  }

  const filtros = raiz['filtros'] as Record<string, unknown> | undefined;
  if (filtros !== undefined) {
    const c = config.filtros;
    const patrones = filtros['patrones'] !== undefined
      ? lista(filtros['patrones'], 'filtros.patrones', 20, 120)
      : c.patrones;
    config.filtros = {
      enabled: filtros['enabled'] !== undefined ? booleano(filtros['enabled'], 'filtros.enabled') : c.enabled,
      palabras: filtros['palabras'] !== undefined ? lista(filtros['palabras'], 'filtros.palabras', 100, 60) : c.palabras,
      frases: filtros['frases'] !== undefined ? lista(filtros['frases'], 'filtros.frases', 100, 60) : c.frases,
      dominiosBloqueados: filtros['dominiosBloqueados'] !== undefined ? lista(filtros['dominiosBloqueados'], 'filtros.dominiosBloqueados', 100, 100) : c.dominiosBloqueados,
      enlacesPermitidos: filtros['enlacesPermitidos'] !== undefined ? lista(filtros['enlacesPermitidos'], 'filtros.enlacesPermitidos', 100, 100) : c.enlacesPermitidos,
      invitacionesPermitidas: filtros['invitacionesPermitidas'] !== undefined ? lista(filtros['invitacionesPermitidas'], 'filtros.invitacionesPermitidas', 100, 30) : c.invitacionesPermitidas,
      patrones,
      bloquearEnlaces: filtros['bloquearEnlaces'] !== undefined ? booleano(filtros['bloquearEnlaces'], 'filtros.bloquearEnlaces') : c.bloquearEnlaces,
      bloquearInvitaciones: filtros['bloquearInvitaciones'] !== undefined ? booleano(filtros['bloquearInvitaciones'], 'filtros.bloquearInvitaciones') : c.bloquearInvitaciones,
      accion: filtros['accion'] !== undefined ? accionDe(filtros['accion'], 'filtros.accion') : c.accion,
      timeoutMs: filtros['timeoutMs'] !== undefined ? timeoutDe(filtros['timeoutMs'], 'filtros.timeoutMs') : c.timeoutMs,
    };
    // Cada patrón debe compilar: se valida aquí, no en tiempo de detección.
    for (const patron of config.filtros.patrones) {
      try {
        new RegExp(patron, 'iu');
      } catch {
        throw new Error(`filtros.patrones: la expresión '${patron}' no compila como regex válida.`);
      }
    }
  }

  const raid = raiz['antiraid'] as Record<string, unknown> | undefined;
  if (raid !== undefined) {
    const c = config.antiraid;
    config.antiraid = {
      enabled: raid['enabled'] !== undefined ? booleano(raid['enabled'], 'antiraid.enabled') : c.enabled,
      umbral: raid['umbral'] !== undefined ? entero(raid['umbral'], 'antiraid.umbral', 3, 100) : c.umbral,
      ventanaMs: raid['ventanaMs'] !== undefined ? entero(raid['ventanaMs'], 'antiraid.ventanaMs', 5_000, 600_000) : c.ventanaMs,
      sensibilidad: raid['sensibilidad'] !== undefined
        ? (requerir(typeof raid['sensibilidad'] === 'string' && SENSIBILIDADES.has(raid['sensibilidad']), 'antiraid.sensibilidad debe ser baja, media o alta.'), raid['sensibilidad'] as Sensibilidad)
        : c.sensibilidad,
      cuentasNuevasDias: raid['cuentasNuevasDias'] !== undefined ? entero(raid['cuentasNuevasDias'], 'antiraid.cuentasNuevasDias', 1, 365) : c.cuentasNuevasDias,
      proporcionCuentasNuevas: raid['proporcionCuentasNuevas'] !== undefined ? decimal(raid['proporcionCuentasNuevas'], 'antiraid.proporcionCuentasNuevas', 0.1, 1) : c.proporcionCuentasNuevas,
      autoEmergencia: raid['autoEmergencia'] !== undefined ? booleano(raid['autoEmergencia'], 'antiraid.autoEmergencia') : c.autoEmergencia,
    };
  }

  const emergencia = raiz['emergencia'] as Record<string, unknown> | undefined;
  if (emergencia !== undefined) {
    const c = config.emergencia;
    config.emergencia = {
      subirVerificacion: emergencia['subirVerificacion'] !== undefined ? booleano(emergencia['subirVerificacion'], 'emergencia.subirVerificacion') : c.subirVerificacion,
      expulsarNuevas: emergencia['expulsarNuevas'] !== undefined ? booleano(emergencia['expulsarNuevas'], 'emergencia.expulsarNuevas') : c.expulsarNuevas,
    };
  }

  if (raiz['enfriamientoAlertasMs'] !== undefined) {
    config.enfriamientoAlertasMs = entero(raiz['enfriamientoAlertasMs'], 'enfriamientoAlertasMs', 1_000, 600_000);
  }
  return config;
}

/** Claves editables por sistema (documentadas en la interfaz de /config). */
export const CLAVES_EDITABLES: Readonly<Record<SistemaProteccion, readonly string[]>> = {
  antispam: ['enabled', 'maxMensajes', 'ventanaMs', 'umbralRepeticion', 'umbralSimilitud', 'canalesDistintos', 'accion', 'timeoutMs'],
  menciones: ['enabled', 'maxPorMensaje', 'maxRepetidas', 'bloquearEveryone', 'accion', 'timeoutMs'],
  filtros: ['enabled', 'palabras', 'frases', 'dominiosBloqueados', 'enlacesPermitidos', 'invitacionesPermitidas', 'patrones', 'bloquearEnlaces', 'bloquearInvitaciones', 'accion', 'timeoutMs'],
  antiraid: ['enabled', 'umbral', 'ventanaMs', 'sensibilidad', 'cuentasNuevasDias', 'proporcionCuentasNuevas', 'autoEmergencia'],
  emergencia: ['subirVerificacion', 'expulsarNuevas'],
};
