import type { Escalon } from '../tipos';
import { aislar, banear, expulsar } from './acciones';
import type { Guild, GuildMember } from 'discord.js';

/**
 * Escalón que corresponde a un número de advertencias activas: solo el paso
 * cuyo umbral coincide exactamente (sin coincidencia se devuelve undefined:
 * no se aplica sanción). Si el número supera todos los umbrales definidos,
 * rige el último paso declarado.
 */
export function escalonPara(escalones: readonly Escalon[], advertenciasActivas: number): Escalon | null {
  if (escalones.length === 0 || advertenciasActivas < 1) {
    return null;
  }
  const exacto = escalones.find((e) => e.at === advertenciasActivas);
  if (exacto !== undefined) {
    return exacto;
  }
  const ultimo = escalones[escalones.length - 1];
  if (ultimo !== undefined && advertenciasActivas > ultimo.at) {
    return ultimo;
  }
  return null;
}

/**
 * Aplica el escalón de sanción progresiva. La jerarquía y las excepciones ya
 * se han comprobado sobre el objetivo; si Discord rechaza la acción se lanza
 * y el llamador registra el resultado real (la advertencia queda registrada,
 * la sanción automática queda como fallada, auditable).
 */
export async function aplicarEscalon(
  entrada: {
    readonly guild: Guild;
    readonly objetivo: GuildMember;
    readonly escalon: Escalon;
    readonly razon: string;
  },
): Promise<void> {
  switch (entrada.escalon.action) {
    case 'none':
      return;
    case 'timeout': {
      const ms = entrada.escalon.durationMs ?? 60_000;
      await aislar(entrada.objetivo, Math.min(ms, 28 * 86_400_000), entrada.razon);
      return;
    }
    case 'kick':
      await expulsar(entrada.objetivo, entrada.razon);
      return;
    case 'ban':
      await banear(entrada.guild, entrada.objetivo.id, entrada.razon, 0);
      return;
  }
}

/** Texto legible del escalón para informes y auditoría. */
export function textoEscalon(escalon: Escalon): string {
  switch (escalon.action) {
    case 'none':
      return 'solo aviso';
    case 'timeout':
      return `timeout de ${Math.round((escalon.durationMs ?? 0) / 60_000)} min`;
    case 'kick':
      return 'expulsión';
    case 'ban':
      return 'baneo permanente';
  }
}
