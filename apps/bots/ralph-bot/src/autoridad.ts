import type { ConfigRalph } from './tipos';

/** Miembro de Discord visto por las comprobaciones de jerarquía de Ralph. */
export interface MiembroJerarquia {
  readonly id: string;
  readonly user: { readonly bot: boolean };
  /** Ids de los roles que tiene (para excepciones y posición). */
  readonly roleIds: readonly string[];
  /** Posición del rol más alto del miembro. */
  readonly posicion: number;
}

/** Guild visto por las comprobaciones. */
export interface ServidorJerarquia {
  readonly ownerId: string;
}

export type MotivoRechazo =
  | 'sin-servidor'
  | 'objetivo-propietario'
  | 'objetivo-bot'
  | 'objetivo-mismo'
  | 'jerarquia-moderador'
  | 'jerarquia-bot'
  | 'excluido-usuario'
  | 'excluido-rol'
  | 'objetivo-desconocido';

const MOTIVOS: Readonly<Record<MotivoRechazo, string>> = {
  'sin-servidor': 'Este comando solo puede usarse dentro de un servidor.',
  'objetivo-propietario': 'El propietario del servidor está protegido y no puede ser sancionado por Ralph.',
  'objetivo-bot': 'Ralph no sanciona a otros bots: usa la jerarquía de roles del servidor para ello.',
  'objetivo-mismo': 'No puedes ejecutar una acción de moderación sobre ti mismo.',
  'jerarquia-moderador': 'No puedes moderar a alguien con un rol igual o superior al tuyo.',
  'jerarquia-bot': 'Ralph no puede actuar sobre ese miembro: su rol es igual o superior al del bot.',
  'excluido-usuario': 'Ese usuario está excluido de la moderación en la configuración del servidor.',
  'excluido-rol': 'Ese miembro tiene un rol excluido de la moderación en la configuración del servidor.',
  'objetivo-desconocido': 'No se pudo encontrar a ese miembro en el servidor.',
};

export function textoMotivoRechazo(motivo: MotivoRechazo): string {
  return MOTIVOS[motivo];
}

/** El propietario del servidor: protección especial, incluso de excepciones. */
export function esPropietario(servidor: ServidorJerarquia, userId: string): boolean {
  return servidor.ownerId === userId;
}

/**
 * Comprueba si el objetivo es sancionable por el moderador dado la
 * configuración del servidor. Devuelve el motivo de rechazo o null si puede
 * sancionarse. La jerarquía de Discord (posición del bot incluida) y el
 * propietario se comprueban siempre: las excepciones nunca las relajan.
 */
export function rechazoDeSancion(entrada: {
  readonly servidor: ServidorJerarquia;
  readonly moderadorId: string;
  readonly moderador: MiembroJerarquia | null;
  readonly bot: MiembroJerarquia;
  readonly objetivo: MiembroJerarquia;
  readonly config: ConfigRalph | null;
}): MotivoRechazo | null {
  if (esPropietario(entrada.servidor, entrada.objetivo.id)) {
    return 'objetivo-propietario';
  }
  if (entrada.objetivo.id === entrada.moderadorId) {
    return 'objetivo-mismo';
  }
  if (entrada.objetivo.user.bot) {
    return 'objetivo-bot';
  }
  if (entrada.config !== null) {
    if (entrada.config.excludedUsers.includes(entrada.objetivo.id)) {
      return 'excluido-usuario';
    }
    if (entrada.objetivo.roleIds.some((rol) => entrada.config!.excludedRoles.includes(rol))) {
      return 'excluido-rol';
    }
  }
  // Jerarquía del moderador: el objetivo debe estar por debajo. Los roles
  // de Ralph no relajan la jerarquía real de Discord.
  if (entrada.moderador !== null && entrada.objetivo.posicion >= entrada.moderador.posicion) {
    return 'jerarquia-moderador';
  }
  // Jerarquía del bot: Ralph debe poder actuar realmente sobre el objetivo.
  if (entrada.objetivo.posicion >= entrada.bot.posicion) {
    return 'jerarquia-bot';
  }
  return null;
}

/** ¿Está el canal excluido de acciones de moderación (purga, bloqueo...)? */
export function canalExcluido(config: ConfigRalph | null, channelId: string): boolean {
  return config?.excludedChannels.includes(channelId) ?? false;
}

/**
 * Comprueba que el moderador declarado es de verdad quien invoca: usado en
 * las interacciones de botones para impedir suplantaciones por customId.
 * El userId llega de la interacción de Discord, no de parámetros.
 */
export function esInvocante(entrada: { readonly interaccionUserId: string; readonly declaradoId: string }): boolean {
  return entrada.interaccionUserId === entrada.declaradoId;
}
