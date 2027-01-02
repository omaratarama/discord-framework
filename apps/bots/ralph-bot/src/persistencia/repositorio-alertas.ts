import type { DatabaseService, TransactionClient } from '@framework/core';
import type { PrismaClient, RalphAlert } from '../generated/prisma';
import type { DetectorProteccion, Severidad, EstadoAlerta } from '../proteccion/tipos';

export interface NuevaAlerta {
  readonly guildId: string;
  readonly detector: DetectorProteccion;
  readonly userId: string;
  readonly channelId?: string;
  readonly messageId?: string;
  readonly severity: Severidad;
  readonly rule: string;
  readonly evidence?: Record<string, unknown>;
  /** Acción automática ya aplicada al crear la alerta (si la hubo). */
  readonly actionTaken?: string;
  readonly caseNumber?: number;
}

/** Resultado de reclamar una alerta para procesarla. */
export type ResultadoReclamo = 'reclamada' | 'ya_en_revision' | 'ya_procesada' | 'inexistente';

/**
 * Repositorio de alertas de protección: numeración secuencial por servidor
 * en transacción serializable (como los casos) y reclamación ATÓMICA de la
 * alerta para que dos moderadores nunca la procesen a la vez.
 */
export class RepositorioAlertas {
  constructor(private readonly database: DatabaseService<PrismaClient>) {}

  /** Registra la alerta con número secuencial único por servidor. */
  async registrar(alerta: NuevaAlerta): Promise<RalphAlert> {
    return this.reintentarSerializable(() =>
      this.database.transaction(
        async (tx) => {
          const numero = await this.reservarNumero(tx, alerta.guildId);
          type Datos = NonNullable<Parameters<typeof tx.ralphAlert.create>[0]['data']>;
          const datos: Datos = {
            guildId: alerta.guildId,
            alertNumber: numero,
            detector: alerta.detector,
            userId: alerta.userId,
            severity: alerta.severity,
            rule: alerta.rule,
            status: 'pendiente',
          };
          if (alerta.channelId !== undefined) datos['channelId'] = alerta.channelId;
          if (alerta.messageId !== undefined) datos['messageId'] = alerta.messageId;
          if (alerta.evidence !== undefined) {
            datos['evidence'] = alerta.evidence as unknown as NonNullable<Datos['evidence']>;
          }
          if (alerta.actionTaken !== undefined) datos['actionTaken'] = alerta.actionTaken;
          if (alerta.caseNumber !== undefined) datos['caseNumber'] = alerta.caseNumber;
          return tx.ralphAlert.create({ data: datos });
        },
        { isolation: 'Serializable' },
      ),
    );
  }

  /** Asocia el mensaje de Discord que contiene los botones de la alerta. */
  async asociarMensaje(guildId: string, alertNumber: number, messageId: string): Promise<void> {
    await this.database
      .getClient()
      .ralphAlert.updateMany({ where: { guildId, alertNumber }, data: { messageId } });
  }

  /** Busca la alerta por el mensaje que la publica (botones tras reinicio). */
  async porMensaje(guildId: string, messageId: string): Promise<RalphAlert | null> {
    return this.database.getClient().ralphAlert.findFirst({ where: { guildId, messageId } });
  }

  async leer(guildId: string, alertNumber: number): Promise<RalphAlert | null> {
    return this.database.getClient().ralphAlert.findFirst({ where: { guildId, alertNumber } });
  }

  /**
   * Reclama la alerta de forma atómica: solo pasa de `pendiente` a
   * `en_revision` para un moderador. El resto de concurrentes recibe
   * `ya_en_revision` o `ya_procesada` (sin sanciones duplicadas).
   */
  async reclamar(guildId: string, alertNumber: number, moderatorId: string): Promise<ResultadoReclamo> {
    const existente = await this.leer(guildId, alertNumber);
    if (existente === null) {
      return 'inexistente';
    }
    if (existente.status !== 'pendiente') {
      return existente.status === 'en_revision' ? 'ya_en_revision' : 'ya_procesada';
    }
    const resultado = await this.database.getClient().ralphAlert.updateMany({
      where: { guildId, alertNumber, status: 'pendiente' },
      data: { status: 'en_revision', processedById: moderatorId },
    });
    return resultado.count === 1 ? 'reclamada' : 'ya_en_revision';
  }

  /** Marca la alerta con su resolución final y el caso vinculado. */
  async resolver(
    guildId: string,
    alertNumber: number,
    estadoFinal: EstadoAlerta,
    detalles: { readonly caseNumber?: number; readonly processedById?: string } = {},
  ): Promise<boolean> {
    const cliente = this.database.getClient();
    type Datos = NonNullable<Parameters<typeof cliente.ralphAlert.updateMany>[0]['data']>;
    const datos: Datos = { status: estadoFinal, processedAt: new Date() };
    if (detalles.caseNumber !== undefined) datos['caseNumber'] = detalles.caseNumber;
    if (detalles.processedById !== undefined) datos['processedById'] = detalles.processedById;
    const resultado = await cliente.ralphAlert.updateMany({
      where: { guildId, alertNumber, status: 'en_revision' },
      data: datos,
    });
    return resultado.count === 1;
  }

  /** Libera una alerta reclamada (p. ej. sanción fallida): vuelve a pendiente. */
  async liberar(guildId: string, alertNumber: number): Promise<boolean> {
    const resultado = await this.database.getClient().ralphAlert.updateMany({
      where: { guildId, alertNumber, status: 'en_revision' },
      data: { status: 'pendiente', processedById: null },
    });
    return resultado.count === 1;
  }

  /** Alertas pendientes o en revisión, recientes primero. */
  async pendientes(guildId: string, desde = 0, cantidad = 10): Promise<readonly RalphAlert[]> {
    return this.database.getClient().ralphAlert.findMany({
      where: { guildId, status: { in: ['pendiente', 'en_revision'] } },
      orderBy: { alertNumber: 'desc' },
      skip: desde,
      take: cantidad,
    });
  }

  /** Recuento por estado para /alertas y /config status. */
  async contarPorEstado(guildId: string): Promise<Record<string, number>> {
    const filas = await this.database.getClient().ralphAlert.groupBy({
      by: ['status'],
      where: { guildId },
      _count: { _all: true },
    });
    const recuento: Record<string, number> = {};
    for (const fila of filas) {
      recuento[fila.status] = fila._count._all;
    }
    return recuento;
  }

  private async reservarNumero(tx: TransactionClient<PrismaClient>, guildId: string): Promise<number> {
    const contador = await tx.ralphAlertCounter.upsert({
      where: { guildId },
      create: { guildId, lastAlert: 1 },
      update: { lastAlert: { increment: 1 } },
    });
    return contador.lastAlert;
  }

  /** Fallos de serialización (P2034): reintento con espera creciente. */
  private async reintentarSerializable<T>(operacion: () => Promise<T>): Promise<T> {
    for (let intento = 0; ; intento += 1) {
      try {
        return await operacion();
      } catch (error) {
        if ((error as { code?: string }).code === 'P2034' && intento < 4) {
          const espera = 15 * (intento + 1) + Math.floor(Math.random() * 25);
          await new Promise((resolver) => setTimeout(resolver, espera));
          continue;
        }
        throw error;
      }
    }
  }
}
