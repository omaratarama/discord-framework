import type { ConfigProteccion } from './proteccion/tipos';
/** Niveles de autorización de Ralph (mapeados a roles reales del servidor). */
export type NivelRalph = 'admin' | 'moderador' | 'ayudante';

/** Tipos de caso de moderación registrados. */
export type TipoCaso =
  | 'ban'
  | 'unban'
  | 'kick'
  | 'timeout'
  | 'untimeout'
  | 'warn'
  | 'clearwarnings'
  | 'purge'
  | 'slowmode'
  | 'lock'
  | 'unlock'
  | 'config'
  | 'emergencia';

/** Resultado real comunicado por Discord para el efecto de un caso. */
export type ResultadoCaso = 'success' | 'failed';

/** Estado del efecto en vigor del caso ('failed': Discord rechazó la acción). */
export type EstadoCaso = 'active' | 'cleared' | 'reverted' | 'applied' | 'failed';

/** Paso de la política de sanciones progresivas. */
export interface Escalon {
  /** Número de advertencias activas que dispara el paso. */
  readonly at: number;
  readonly action: 'none' | 'timeout' | 'kick' | 'ban';
  /** Duración del timeout en ms (solo con action 'timeout'). */
  readonly durationMs?: number;
}

/** Configuración de moderación de un servidor. */
export interface ConfigRalph {
  readonly guildId: string;
  readonly adminRoles: readonly string[];
  readonly moderatorRoles: readonly string[];
  readonly helperRoles: readonly string[];
  readonly logChannelId: string | null;
  readonly excludedUsers: readonly string[];
  readonly excludedRoles: readonly string[];
  readonly excludedChannels: readonly string[];
  readonly escalones: readonly Escalon[];
  /** Configuración de protección (Fase 2); ilegible ⇒ todo desactivado. */
  readonly protection: ConfigProteccion;
  readonly setupComplete: boolean;
}

/** Campos modificables del asistente y de /config. */
export type CamposConfigurables = Partial<
  Pick<
    ConfigRalph,
    | 'adminRoles'
    | 'moderatorRoles'
    | 'helperRoles'
    | 'logChannelId'
    | 'excludedUsers'
    | 'excludedRoles'
    | 'excludedChannels'
    | 'escalones'
    | 'protection'
  >
>;
