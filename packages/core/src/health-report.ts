import { errorMessage, type HealthReport } from '@framework/shared';

/** Entrada de servicio iniciado para el informe de salud. */
export interface ServiceEntry {
  readonly name: string;
  readonly service: { health?(): Promise<HealthReport> };
}

/** Agrega la salud de los servicios y de Discord en un `BotHealth` parcial. */
export async function aggregateHealth(
  services: readonly ServiceEntry[],
  discord: HealthReport,
): Promise<{ healthy: boolean; services: Record<string, HealthReport>; discord: HealthReport }> {
  const reports: Record<string, HealthReport> = {};
  let healthy = true;

  for (const { name, service } of services) {
    let report: HealthReport;
    if (service.health === undefined) {
      report = { healthy: true, detail: 'sin comprobación de salud' };
    } else {
      try {
        report = await service.health();
      } catch (error) {
        report = { healthy: false, detail: errorMessage(error) };
      }
    }
    reports[name] = report;
    if (!report.healthy) {
      healthy = false;
    }
  }

  if (!discord.healthy) {
    healthy = false;
  }
  return { healthy, services: reports, discord };
}
