import type {
  ConfigAntiraid,
  ConfigAntispam,
  ConfigFiltros,
  ConfigMenciones,
  Severidad,
} from './tipos';
import {
  dominioPertenece,
  invitacionesDe,
  normalizarTexto,
  palabrasDe,
  similitud,
  urlsDe,
} from './texto';
import type { VentanaIncorporaciones, VentanaMensajes } from './ventanas';

/** Mensaje visto por los detectores (Message de discord.js lo satisface). */
export interface MensajeAnalizable {
  readonly guildId: string;
  readonly canalId: string;
  readonly usuarioId: string;
  readonly contenido: string;
  /** Ids de usuarios mencionados por el mensaje (sin @everyone). */
  readonly mencionesUsuarios: readonly string[];
  readonly mencionaEveryone: boolean;
  readonly t: number;
}

/** Detección con su gravedad, regla y evidencia. */
export interface Infraccion {
  readonly detector: 'antispam' | 'menciones' | 'filtros' | 'antiraid';
  readonly severity: Severidad;
  /** Regla concreta que se incumplió (texto legible para la alerta). */
  readonly rule: string;
  readonly evidence: Record<string, unknown>;
}

const SEVERIDADES_LEIBLES: Readonly<Record<Severidad, string>> = {
  baja: 'Baja', media: 'Media', alta: 'Alta', critica: 'Crítica',
};

export function severidadLegible(severidad: Severidad): string {
  return SEVERIDADES_LEIBLES[severidad];
}

/**
 * Anti-Spam / Anti-Flood: frecuencia dentro de la ventana, mensajes
 * prácticamente idénticos y el mismo contenido propagado por varios canales.
 */
export function detectarAntispam(config: ConfigAntispam, ventana: VentanaMensajes): Infraccion | null {
  if (!config.enabled) {
    return null;
  }
  const entradas = ventana.entradas;
  const ultima = entradas[entradas.length - 1];
  if (ultima === undefined) {
    return null;
  }
  // 1) Flood: más mensajes de los tolerados dentro de la ventana.
  if (entradas.length > config.maxMensajes) {
    return {
      detector: 'antispam',
      severity: 'alta',
      rule: `Flood: ${entradas.length} mensajes en ${Math.round(config.ventanaMs / 1000)} s (máximo ${config.maxMensajes}).`,
      evidence: {
        mensajes: entradas.length,
        ventanaS: Math.round(config.ventanaMs / 1000),
        maxMensajes: config.maxMensajes,
        sugerenciaTimeoutMs: config.accion === 'timeout' ? config.timeoutMs : undefined,
      },
    };
  }
  // 2) Multicanal (gravedad alta): el mismo contenido en varios canales.
  if (config.canalesDistintos >= 2) {
    const canales = new Set<string>();
    for (const e of entradas) {
      if (similitud(e.huella, ultima.huella) >= config.umbralSimilitud) {
        canales.add(e.canal);
      }
    }
    if (canales.size >= config.canalesDistintos) {
      return {
        detector: 'antispam',
        severity: 'alta',
        rule: `Flood multicanal: mismo contenido en ${canales.size} canales distintos.`,
        evidence: {
          canales: [...canales],
          extracto: ultima.huella.slice(0, 180),
          sugerenciaTimeoutMs: config.accion === 'timeout' ? config.timeoutMs : undefined,
        },
      };
    }
  }
  // 3) Repetición (gravedad media): mensajes prácticamente idénticos.
  if (config.umbralRepeticion >= 2) {
    const similares = entradas.filter(
      (e) => e.huella.length > 0 && similitud(e.huella, ultima.huella) >= config.umbralSimilitud,
    );
    if (similares.length >= config.umbralRepeticion) {
      return {
        detector: 'antispam',
        severity: 'media',
        rule: `Repetición: ${similares.length} mensajes prácticamente idénticos (similitud ≥ ${config.umbralSimilitud}).`,
        evidence: {
          repetidos: similares.length,
          similitud: config.umbralSimilitud,
          extracto: ultima.huella.slice(0, 180),
          sugerenciaTimeoutMs: config.accion === 'timeout' ? config.timeoutMs : undefined,
        },
      };
    }
  }
  return null;
}

/** Control de menciones: exceso por mensaje, repetición y @everyone/@here. */
export function detectarMenciones(config: ConfigMenciones, mensaje: MensajeAnalizable, ventana: VentanaMensajes): Infraccion | null {
  if (!config.enabled) {
    return null;
  }
  if (mensaje.mencionaEveryone && config.bloquearEveryone) {
    return {
      detector: 'menciones',
      severity: 'alta',
      rule: 'Mención masiva: uso de @everyone/@here bloqueado por la configuración.',
      evidence: { menciones: mensaje.mencionesUsuarios.length, everyone: true },
    };
  }
  if (mensaje.mencionesUsuarios.length > config.maxPorMensaje) {
    return {
      detector: 'menciones',
      severity: 'media',
      rule: `Menciones excesivas: ${mensaje.mencionesUsuarios.length} en un solo mensaje (máximo ${config.maxPorMensaje}).`,
      evidence: {
        menciones: mensaje.mencionesUsuarios.length,
        maxPorMensaje: config.maxPorMensaje,
      },
    };
  }
  let objetivoMasRepetido: { id: string; veces: number } | null = null;
  for (const [id, veces] of ventana.menciones) {
    if (veces >= config.maxRepetidas && (objetivoMasRepetido === null || veces > objetivoMasRepetido.veces)) {
      objetivoMasRepetido = { id, veces };
    }
  }
  if (objetivoMasRepetido !== null) {
    return {
      detector: 'menciones',
      severity: 'media',
      rule: `Acoso por mención: ${objetivoMasRepetido.veces} menciones a un mismo usuario en la ventana.`,
      evidence: { objetivo: objetivoMasRepetido.id, veces: objetivoMasRepetido.veces },
    };
  }
  return null;
}

/** Filtros de contenido: palabras, frases, invitaciones, enlaces y patrones. */
export function detectarFiltros(config: ConfigFiltros, contenido: string): Infraccion | null {
  if (!config.enabled) {
    return null;
  }
  const normalizado = normalizarTexto(contenido);
  if (normalizado === '') {
    return null;
  }

  // Invitaciones de Discord: bloqueadas salvo códigos explícitamente permitidos.
  if (config.bloquearInvitaciones) {
    const codigos = invitacionesDe(contenido);
    const bloqueadas = codigos.filter((c) => !config.invitacionesPermitidas.includes(c));
    if (bloqueadas.length > 0) {
      return {
        detector: 'filtros',
        severity: 'media',
        rule: `Invitación de Discord no permitida (${bloqueadas.length}).`,
        evidence: { invitaciones: bloqueadas.slice(0, 5) },
      };
    }
  }

  // Palabras prohibidas: coincidencia por palabra suelta (sin subcadenas
  // falsas: "clase" no se filtra por "ase").
  if (config.palabras.length > 0) {
    const tokens = new Set(palabrasDe(normalizado));
    const prohibidas = config.palabras.map((p) => normalizarTexto(p)).filter((p) => tokens.has(p));
    if (prohibidas.length > 0) {
      return {
        detector: 'filtros',
        severity: 'baja',
        rule: `Palabra prohibida: '${prohibidas[0]}'${prohibidas.length > 1 ? ` (+${prohibidas.length - 1} más)` : ''}.`,
        evidence: { palabras: prohibidas.slice(0, 5) },
      };
    }
  }

  // Frases prohibidas: subcadena sobre el texto normalizado.
  if (config.frases.length > 0) {
    const frase = config.frases.map((f) => normalizarTexto(f)).find((f) => f !== '' && normalizado.includes(f));
    if (frase !== undefined) {
      return {
        detector: 'filtros',
        severity: 'media',
        rule: `Expresión prohibida detectada.`,
        evidence: { frase: frase.slice(0, 60) },
      };
    }
  }

  // Enlaces: dominios bloqueados siempre; el resto solo si se bloquean enlaces.
  const urls = urlsDe(contenido);
  for (const url of urls) {
    const dominio = config.dominiosBloqueados.find((d) => dominioPertenece(url.hostname, d));
    if (dominio !== undefined) {
      return {
        detector: 'filtros',
        severity: 'media',
        rule: `Enlace a dominio bloqueado ('${dominio}').`,
        evidence: { dominio, url: url.hostname },
      };
    }
  }
  if (config.bloquearEnlaces) {
    const noPermitida = urls.some((u) => !config.enlacesPermitidos.some((d) => dominioPertenece(u.hostname, d)));
    if (noPermitida) {
      return {
        detector: 'filtros',
        severity: 'baja',
        rule: 'Enlace externo no permitido por la política del servidor.',
        evidence: {},
      };
    }
  }

  // Patrones personalizados de los administradores (regex validada al guardar).
  for (const patron of config.patrones) {
    let coincide = false;
    try {
      coincide = new RegExp(patron, 'iu').test(normalizado);
    } catch {
      coincide = false; // Patrón inválido ya validado al guardar: se ignora.
    }
    if (coincide) {
      return {
        detector: 'filtros',
        severity: 'media',
        rule: `Patrón personalizado coincidente (${patron.slice(0, 60)}).`,
        evidence: { patron: patron.slice(0, 60) },
      };
    }
  }
  return null;
}

/** Resultado del detector anti-raid. */
export interface DeteccionRaid {
  readonly infraccion: Infraccion;
  readonly conCuentasNuevas: boolean;
}

/** Anti-Raid: incorporaciones en masa, con proporción de cuentas recién creadas. */
export function detectarRaid(config: ConfigAntiraid, ventana: VentanaIncorporaciones): DeteccionRaid | null {
  if (!config.enabled || ventana.total < 3) {
    return null;
  }
  const multiplicador = config.sensibilidad === 'baja' ? 1.5 : config.sensibilidad === 'alta' ? 0.5 : 1;
  const umbralEfectivo = Math.max(3, Math.round(config.umbral * multiplicador));
  if (ventana.total < umbralEfectivo) {
    return null;
  }
  const proporcion = ventana.total > 0 ? ventana.cuentasNuevas / ventana.total : 0;
  const conCuentasNuevas = proporcion >= config.proporcionCuentasNuevas;
  return {
    infraccion: {
      detector: 'antiraid',
      severity: conCuentasNuevas ? 'critica' : 'alta',
      rule: conCuentasNuevas
        ? `Posible raid: ${ventana.total} incorporaciones en ${Math.round(config.ventanaMs / 1000)} s con ${Math.round(proporcion * 100)}% de cuentas nuevas.`
        : `Incorporaciones inusualmente rápidas: ${ventana.total} en ${Math.round(config.ventanaMs / 1000)} s.`,
      evidence: {
        incorporaciones: ventana.total,
        cuentasNuevas: ventana.cuentasNuevas,
        proporcion: Math.round(proporcion * 100) / 100,
        ventanaS: Math.round(config.ventanaMs / 1000),
        umbralEfectivo,
        sensibilidad: config.sensibilidad,
      },
    },
    conCuentasNuevas,
  };
}
