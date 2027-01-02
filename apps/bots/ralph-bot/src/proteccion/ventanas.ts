/**
 * Estado temporal de la protección: ventanas deslizantes en memoria del
 * proceso. Ralph despacha los eventos de Discord de forma secuencial en un
 * único proceso, así que el estado en memoria es consistente; no se consulta
 * PostgreSQL por cada mensaje y no bloquea el event loop. Las ventanas son
 * efímeras por diseño (una ventana de flood no tiene valor tras expirar),
 * por lo que no se persisten: tras un reinicio se reconstruyen con los
 * mensajes siguientes.
 */

/** Un mensaje observado dentro de la ventana de su usuario. */
export interface EntradaMensaje {
  readonly t: number;
  readonly huella: string;
  readonly canal: string;
  readonly menciones: readonly string[];
}

/** Una incorporación observada dentro de la ventana anti-raid del servidor. */
export interface EntradaIncorporacion {
  readonly t: number;
  readonly cuentaNueva: boolean;
}

/** Recuento de menciones por usuario objetivo dentro de la ventana. */
export type RecuentoMenciones = ReadonlyMap<string, number>;

/** Ventana de mensajes resultante de registrar uno nuevo. */
export interface VentanaMensajes {
  readonly entradas: readonly EntradaMensaje[];
  readonly menciones: RecuentoMenciones;
}

/** Estadísticas de incorporaciones tras registrar una nueva. */
export interface VentanaIncorporaciones {
  readonly total: number;
  readonly cuentasNuevas: number;
}

/**
 * Ventanas deslizantes por servidor y usuario, con poda periódica y
 * enfriamiento de alertas (antiflood de alertas por usuario+detector).
 */
export class VentanasProteccion {
  private readonly mensajes = new Map<string, EntradaMensaje[]>();
  private readonly incorporaciones = new Map<string, EntradaIncorporacion[]>();
  private readonly alertas = new Map<string, number>();
  private ultimaPoda = Date.now();

  /** Registra un mensaje y devuelve la ventana vigente del usuario. */
  registrarMensaje(guildId: string, userId: string, huella: string, canal: string, menciones: readonly string[], ventanaMs: number): VentanaMensajes {
    this.podarSiToca();
    const clave = `${guildId}:${userId}`;
    const ahora = Date.now();
    const vigentes = (this.mensajes.get(clave) ?? []).filter((e) => ahora - e.t <= ventanaMs);
    const entrada: EntradaMensaje = { t: ahora, huella, canal, menciones };
    vigentes.push(entrada);
    this.mensajes.set(clave, vigentes);

    const recuento = new Map<string, number>();
    for (const e of vigentes) {
      for (const objetivo of e.menciones) {
        recuento.set(objetivo, (recuento.get(objetivo) ?? 0) + 1);
      }
    }
    return { entradas: vigentes, menciones: recuento };
  }

  /** Registra una incorporación y devuelve las estadísticas de su ventana. */
  registrarIncorporacion(guildId: string, cuentaNueva: boolean, ventanaMs: number): VentanaIncorporaciones {
    this.podarSiToca();
    const ahora = Date.now();
    const vigentes = (this.incorporaciones.get(guildId) ?? []).filter((e) => ahora - e.t <= ventanaMs);
    vigentes.push({ t: ahora, cuentaNueva });
    this.incorporaciones.set(guildId, vigentes);
    return {
      total: vigentes.length,
      cuentasNuevas: vigentes.filter((e) => e.cuentaNueva).length,
    };
  }

  /** ¿Sigue dentro del enfriamiento una alerta anterior del mismo tipo? */
  alertaReciente(guildId: string, userId: string, detector: string, enfriamientoMs: number, ahora = Date.now()): boolean {
    const clave = `${guildId}:${userId}:${detector}`;
    const ultima = this.alertas.get(clave);
    return ultima !== undefined && ahora - ultima < enfriamientoMs;
  }

  /** Marca la alerta actual para el enfriamiento posterior. */
  marcarAlerta(guildId: string, userId: string, detector: string, ahora = Date.now()): void {
    this.alertas.set(`${guildId}:${userId}:${detector}`, ahora);
  }

  /** Poda periódica de entradas expiradas y mapas vacíos. */
  private podarSiToca(): void {
    const ahora = Date.now();
    if (ahora - this.ultimaPoda < 30_000) {
      return;
    }
    this.ultimaPoda = ahora;
    // Poda conservadora: la ventana más larga configurada es de 10 minutos.
    const horizonte = 10 * 60_000;
    for (const [clave, entradas] of this.mensajes) {
      const vivas = entradas.filter((e) => ahora - e.t <= horizonte);
      if (vivas.length === 0) {
        this.mensajes.delete(clave);
      } else {
        this.mensajes.set(clave, vivas);
      }
    }
    for (const [clave, entradas] of this.incorporaciones) {
      const vivas = entradas.filter((e) => ahora - e.t <= horizonte);
      if (vivas.length === 0) {
        this.incorporaciones.delete(clave);
      } else {
        this.incorporaciones.set(clave, vivas);
      }
    }
    for (const [clave, t] of this.alertas) {
      if (ahora - t > horizonte) {
        this.alertas.delete(clave);
      }
    }
  }
}
