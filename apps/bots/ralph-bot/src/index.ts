import { join, resolve } from 'node:path';
import { applyEnvVars, readEnvFile, runBot } from '@framework/core';

/**
 * Punto de entrada de Ralph. El .env se aplica ANTES de evaluar la
 * definición (importación tardía de la configuración) para que el ámbito de
 * sincronización de comandos dependa de las variables de Ralph sin duplicar
 * la carga: runBot reaplica el .env de forma idempotente.
 */
export async function main(mode: 'serve' | 'check' = 'serve'): Promise<void> {
  const appDir = resolve(__dirname, '..');
  const archivo = readEnvFile(join(appDir, '.env'));
  if (archivo.found) {
    applyEnvVars(archivo.values);
  }
  // Las tablas se crean/actualizan automáticamente en cada arranque si falta
  // alguna (migrate deploy: aditivo e idempotente). Sin DATABASE_URL válida
  // el arranque se detiene con un error claro (fail-safe).
  const url = process.env['DATABASE_URL'];
  if (url !== undefined && url.trim() !== '') {
    const { asegurarEsquema } = await import('./esquema');
    asegurarEsquema(appDir, url.trim());
  }
  const { botDefinition } = await import('./config');
  await runBot(botDefinition, { appDir, mode });
}

if (typeof require === 'function' && require.main === module) {
  void main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}

export { botDefinition } from './config';
