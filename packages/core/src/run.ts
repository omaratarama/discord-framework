import { join } from 'node:path';
import { applyEnvVars, errorMessage, readEnvFile } from '@framework/shared';
import type { Logger } from '@framework/logger';
import type { HealthReport } from '@framework/shared';
import { createBot } from './create-bot';
import type { BotDefinition, BotHealth, BotInstance } from './definition';
import type { BotEnvFields } from './env/common-bot-env';
import type { InferOutput } from '@framework/validation';

export type BotRunMode = 'serve' | 'check';

export interface RunBotOptions {
  /** Carpeta raíz de la aplicación (donde reside su archivo .env). */
  readonly appDir: string;
  readonly mode?: BotRunMode;
}

/**
 * Carga el .env de la aplicación, crea el bot y gestiona su ciclo completo:
 * arranque, apagado controlado por señales y comprobación de salud en modo check.
 */
export async function runBot<S extends BotEnvFields>(
  definition: BotDefinition<S>,
  options: RunBotOptions,
): Promise<void> {
  const mode = options.mode ?? 'serve';
  cargarEnvDeLaApp(options.appDir);
  const bot = createBot(definition);
  if (mode === 'check') {
    await ejecutarComprobacion(bot);
  } else {
    await ejecutarServicio(bot);
  }
}

function cargarEnvDeLaApp(appDir: string): void {
  const archivo = readEnvFile(join(appDir, '.env'));
  if (archivo.found) {
    applyEnvVars(archivo.values);
    return;
  }
  console.info(
    `[framework] No se encontró .env en '${appDir}'; se usan solo las variables ya presentes en el proceso.`,
  );
}

async function ejecutarServicio<S extends BotEnvFields>(bot: BotInstance<InferOutput<S>>): Promise<void> {
  try {
    await bot.start();
  } catch (error) {
    bot.logger.error(`No se pudo iniciar el bot: ${errorMessage(error)}`);
    process.exitCode = 1;
    return;
  }

  // Mantiene vivo el proceso en modo local sin conexiones de larga duración.
  setInterval(() => undefined, 60_000);

  const apagar = (senal: string): void => {
    bot.logger.info(`Señal ${senal} recibida: apagado controlado...`);
    void bot
      .stop()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        bot.logger.error(`Error durante el apagado: ${errorMessage(error)}`);
        process.exit(1);
      });
  };

  process.once('SIGINT', () => apagar('SIGINT'));
  process.once('SIGTERM', () => apagar('SIGTERM'));
  process.on('unhandledRejection', (reason: unknown) => {
    bot.logger.error(`Promesa rechazada no manejada: ${errorMessage(reason)}`);
    void bot.stop()
      .catch(() => undefined)
      .finally(() => process.exit(1));
  });
}

async function ejecutarComprobacion<S extends BotEnvFields>(bot: BotInstance<InferOutput<S>>): Promise<void> {
  try {
    await bot.start();
    const salud = await bot.health();
    informarSalud(bot.logger, salud);
    await bot.stop();
    if (!salud.healthy) {
      process.exitCode = 1;
    }
  } catch (error) {
    bot.logger.error(`La comprobación falló: ${errorMessage(error)}`);
    process.exitCode = 1;
  }
}

function informarSalud(logger: Logger, salud: BotHealth): void {
  logger.info(`Comprobación del bot '${salud.botId}' (modo ${salud.mode}):`);
  logger.info(`  Discord: ${formatear(salud.discord)}`);
  for (const [name, report] of Object.entries(salud.services)) {
    logger.info(`  Servicio '${name}': ${formatear(report)}`);
  }
  if (salud.scheduler !== undefined) {
    logger.info(`  Planificador: ${formatear(salud.scheduler)}`);
  }
  logger.info(`Resultado general: ${salud.healthy ? 'CORRECTO' : 'FALLO'}.`);
}

function formatear(report: HealthReport): string {
  return `${report.healthy ? 'CORRECTO' : 'FALLO'}${report.detail !== undefined ? ` — ${report.detail}` : ''}`;
}
