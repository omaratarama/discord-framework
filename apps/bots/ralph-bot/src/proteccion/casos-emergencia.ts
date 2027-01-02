import { dependencias } from '../dependencias';
import type { RalphAlert } from '../generated/prisma';
import type { ConfigRalph } from '../tipos';

/** Registra el caso 'emergencia' (activación o desactivación) y lo devuelve. */
export async function ejecutarYCargarCasoEmergencia(
  config: ConfigRalph,
  entrada: {
    readonly guildId: string;
    readonly activadoPorId: string;
    readonly motivo: string;
    readonly activacion: 'manual' | 'automatica';
    readonly canales: readonly string[];
    readonly verificacionSubida: boolean;
    readonly fallos: readonly string[];
    readonly desactivacion?: boolean;
    readonly respetados?: readonly string[];
  },
): Promise<{ readonly caseNumber: number }> {
  const deps = dependencias();
  const caso = await deps.reposCasos.registrar({
    guildId: entrada.guildId,
    moderatorId: entrada.activadoPorId,
    type: 'emergencia',
    reason: `${entrada.desactivacion === true ? 'Desactivación' : 'Activación'} del modo de emergencia: ${entrada.motivo}`.slice(0, 500),
    outcome: 'success',
    status: 'applied',
    metadata: {
      emergencia: true,
      desactivacion: entrada.desactivacion === true,
      activacion: entrada.activacion,
      canales: entrada.canales,
      ...(entrada.respetados !== undefined ? { respetados: entrada.respetados } : {}),
      ...(entrada.verificacionSubida ? { verificacionSubida: true } : {}),
      ...(entrada.fallos.length > 0 ? { fallos: entrada.fallos.slice(0, 10) } : {}),
    },
  });
  void config;
  return { caseNumber: caso.caseNumber };
}

/** Vincula la alerta con el caso y la acción aplicada (tras ejecutarla). */
export async function cerrarAlertaConCaso(
  alerta: RalphAlert,
  accion: string,
  caseNumber: number | null,
): Promise<void> {
  const deps = dependencias();
  const cliente = deps.database.getClient();
  type Datos = NonNullable<Parameters<typeof cliente.ralphAlert.updateMany>[0]['data']>;
  const datos: Datos = { actionTaken: accion };
  if (caseNumber !== null) {
    datos['caseNumber'] = caseNumber;
  }
  await cliente.ralphAlert.updateMany({ where: { id: alerta.id }, data: datos });
}
