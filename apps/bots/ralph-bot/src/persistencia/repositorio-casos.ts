import type { DatabaseService, TransactionClient } from '@framework/core';
import type { PrismaClient, RalphCase } from '../generated/prisma';
import type { EstadoCaso, ResultadoCaso, TipoCaso } from '../tipos';

export interface NuevoCaso {
  readonly guildId: string;
  readonly moderatorId: string;
  readonly targetId?: string;
  readonly type: TipoCaso;
  readonly reason?: string;
  readonly durationMs?: number;
  readonly outcome: ResultadoCaso;
  readonly status: EstadoCaso;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Repositorio de casos de moderación: numeración secuencial por servidor y
 * creación transaccional (contador + caso) para que el identificador sea
 * único y no ambiguo bajo concurrencia.
 */
export class RepositorioCasos {
  constructor(private readonly database: DatabaseService<PrismaClient>) {}

  /**
   * Registra un caso dentro de una transacción serializable: reserva el
   * número del caso y lo inserta junto con su resultado real. Ante un
   * conflicto de serialización (P2034) reintenta una vez.
   */
  async registrar(caso: NuevoCaso): Promise<RalphCase> {
    return this.reintentarSerializable(() =>
      this.database.transaction(
        async (tx) => {
          const numero = await this.reservarNumero(tx, caso.guildId);
          type DatosCaso = NonNullable<Parameters<typeof tx.ralphCase.create>[0]['data']>;
          const datos: DatosCaso = {
            guildId: caso.guildId,
            caseNumber: numero,
            moderatorId: caso.moderatorId,
            type: caso.type,
            outcome: caso.outcome,
            status: caso.status,
          };
          if (caso.targetId !== undefined) datos['targetId'] = caso.targetId;
          if (caso.reason !== undefined) datos['reason'] = caso.reason;
          if (caso.durationMs !== undefined) datos['durationMs'] = BigInt(caso.durationMs);
          if (caso.metadata !== undefined) {
            datos['metadata'] = caso.metadata as unknown as NonNullable<DatosCaso['metadata']>;
          }
          return tx.ralphCase.create({ data: datos });
        },
        { isolation: 'Serializable' },
      ),
    );
  }

  /** Advertencias activas del usuario en el servidor (los casos warn activos). */
  async advertenciasActivas(guildId: string, userId: string): Promise<readonly RalphCase[]> {
    return this.database
      .getClient()
      .ralphCase.findMany({
        where: { guildId, type: 'warn', targetId: userId, status: 'active' },
        orderBy: { createdAt: 'asc' },
      });
  }

  /**
   * Limpia las advertencias activas del usuario y registra el caso de
   * limpieza, todo en una transacción serializable (sin duplicados ni
   * recuentos inconsistentes bajo /warn concurrentes).
   */
  async limpiarAdvertencias(guildId: string, userId: string, moderatorId: string, reason?: string): Promise<{ limpiadas: number; caso: RalphCase }> {
    return this.reintentarSerializable(() =>
      this.database.transaction(
        async (tx) => {
          const activas = await tx.ralphCase.findMany({
            where: { guildId, type: 'warn', targetId: userId, status: 'active' },
            select: { id: true },
          });
          if (activas.length > 0) {
            await tx.ralphCase.updateMany({
              where: { id: { in: activas.map((c) => c.id) } },
              data: { status: 'cleared' },
            });
          }
          const numero = await this.reservarNumero(tx, guildId);
          const caso = await tx.ralphCase.create({
            data: {
              guildId,
              caseNumber: numero,
              moderatorId,
              targetId: userId,
              type: 'clearwarnings',
              ...(reason !== undefined ? { reason } : {}),
              outcome: 'success',
              status: 'applied',
              metadata: { limpiadas: activas.length, casosLimpiados: activas.map((c) => c.id) },
            },
          });
          return { limpiadas: activas.length, caso };
        },
        { isolation: 'Serializable' },
      ),
    );
  }

  /** Historial del servidor, paginado por fecha descendente. */
  async historial(guildId: string, desde = 0, cantidad = 10): Promise<readonly RalphCase[]> {
    return this.database.getClient().ralphCase.findMany({
      where: { guildId },
      orderBy: { createdAt: 'desc' },
      skip: desde,
      take: cantidad,
    });
  }

  /** Historial de un usuario concreto. */
  async historialDeUsuario(guildId: string, userId: string): Promise<readonly RalphCase[]> {
    return this.database.getClient().ralphCase.findMany({
      where: { guildId, targetId: userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async reservarNumero(tx: TransactionClient<PrismaClient>, guildId: string): Promise<number> {
    const contador = await tx.ralphCaseCounter.upsert({
      where: { guildId },
      create: { guildId, lastCase: 1 },
      update: { lastCase: { increment: 1 } },
    });
    return contador.lastCase;
  }

  /**
   * Prisma marca los fallos de serialización con P2034 (reintentables).
   * Bajo concurrencia alta un único reintento no basta: se reintenta con
   * espera creciente y jitter un máximo de 4 veces antes de rendirse.
   */
  private async reintentarSerializable<T>(operacion: () => Promise<T>): Promise<T> {
    const MAXIMO_REINTENTOS = 4;
    for (let intento = 0; ; intento += 1) {
      try {
        return await operacion();
      } catch (error) {
        if ((error as { code?: string }).code === 'P2034' && intento < MAXIMO_REINTENTOS) {
          const espera = 15 * (intento + 1) + Math.floor(Math.random() * 25);
          await new Promise((resolver) => setTimeout(resolver, espera));
          continue;
        }
        throw error;
      }
    }
  }
}
