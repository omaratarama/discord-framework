import type { DatabaseService } from '@framework/core';
import type { PrismaClient, RalphEmergency } from '../generated/prisma';

/** Captura del estado anterior de lo que Ralph modifica en una emergencia. */
export interface CapturaEmergencia {
  /** Por canal: valor previo de SendMessages para @everyone (null = heredado). */
  readonly canales: Readonly<Record<string, boolean | null>>;
  /** Nivel de verificación previo si se subió (si no, ausente). */
  readonly verificacionPrevia?: number;
}

/** Medidas aplicadas por Ralph durante la emergencia. */
export interface MedidasEmergencia {
  readonly canalesBloqueados: readonly string[];
  readonly verificacionSubida: boolean;
  readonly controlIncorporaciones: boolean;
  readonly activacion: 'manual' | 'automatica';
}

export interface AltaEmergencia {
  readonly reason: string;
  readonly activatedById: string;
  readonly snapshot: CapturaEmergencia;
  readonly measures: MedidasEmergencia;
}

/**
 * Estado del modo de emergencia por servidor. La activación y desactivación
 * son idempotentes (una sola fila por servidor con `active` como guarda).
 */
export class RepositorioEmergencia {
  constructor(private readonly database: DatabaseService<PrismaClient>) {}

  async leer(guildId: string): Promise<RalphEmergency | null> {
    return this.database.getClient().ralphEmergency.findUnique({ where: { guildId } });
  }

  /** Activa (o reactiva) el modo de emergencia con su captura y medidas. */
  async activar(guildId: string, alta: AltaEmergencia): Promise<RalphEmergency> {
    const cliente = this.database.getClient();
    type Datos = Parameters<typeof cliente.ralphEmergency.upsert>[0];
    const snapshot = alta.snapshot as unknown as Datos['create']['snapshot'];
    const measures = alta.measures as unknown as Datos['create']['measures'];
    return cliente.ralphEmergency.upsert({
      where: { guildId },
      create: {
        guildId,
        active: true,
        reason: alta.reason,
        activatedById: alta.activatedById,
        activatedAt: new Date(),
        deactivatedAt: null,
        snapshot,
        measures,
      },
      update: {
        active: true,
        reason: alta.reason,
        activatedById: alta.activatedById,
        activatedAt: new Date(),
        deactivatedAt: null,
        snapshot,
        measures,
      },
    });
  }

  /** Desactiva la emergencia (guarda cuándo y por quién). */
  async desactivar(guildId: string, deactivatedById: string): Promise<boolean> {
    const resultado = await this.database.getClient().ralphEmergency.updateMany({
      where: { guildId, active: true },
      data: { active: false, deactivatedAt: new Date() },
    });
    void deactivatedById;
    return resultado.count === 1;
  }
}
