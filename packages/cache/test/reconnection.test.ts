import { describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCacheService } from '@framework/cache';
import { createLogger, type Logger } from '@framework/logger';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const PUERTO = 6399;

/** Resuelve un binario de Redis local: variable de entorno o PATH. */
function resolver(nombreEnv: string): string | undefined {
  const desdeEnv = process.env[nombreEnv];
  if (desdeEnv !== undefined && desdeEnv !== '') {
    return desdeEnv;
  }
  const binario = nombreEnv === 'REDIS_SERVER_BIN' ? 'redis-server' : 'redis-cli';
  const cual = spawnSync(binario, ['--version'], { shell: true });
  return cual.status === 0 ? binario : undefined;
}

const redisBinario = resolver('REDIS_SERVER_BIN');
const redisCli = resolver('REDIS_CLI_BIN');
const disponibles = redisBinario !== undefined && redisCli !== undefined;

/**
 * Prueba de reconexión con instancia dedicada (puerto 6399): el servicio
 * supervisa la reconexión de ioredis y recupera las operaciones cuando el
 * servidor vuelve. Requiere binarios redis-server/redis-cli locales (en PATH o
 * vía REDIS_SERVER_BIN/REDIS_CLI_BIN); sin ellos, la prueba queda PENDIENTE.
 */
describe.skipIf(!disponibles)('CacheService reconexión con Redis real', () => {
  it('se reconecta y recupera operaciones tras reiniciar el servidor', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'redis-recon-'));
    const iniciar = (): void => {
      const proceso = spawn(
        redisBinario as string,
        ['--port', String(PUERTO), '--daemonize', 'no', '--save', '', '--appendonly', 'no'],
        { cwd: dir, stdio: 'ignore', detached: true, env: { ...process.env } },
      );
      proceso.unref();
    };
    const parar = (): void => {
      spawnSync(`${redisCli} -p ${PUERTO} shutdown nosave`, { shell: true, env: { ...process.env } });
    };
    const esperar = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));

    try {
      iniciar();
      await esperar(800);
      const servicio = createCacheService({
        url: `redis://127.0.0.1:${PUERTO}`,
        prefix: 'reconexion:',
        logger,
      });
      await servicio.start();
      await servicio.api().setString('prueba', 'antes');
      expect(await servicio.api().getString('prueba')).toBe('antes');

      parar();
      await esperar(800); // sin servidor: las operaciones degradan
      expect(await servicio.api().getString('prueba')).toBeNull();

      iniciar();
      await esperar(2500); // ioredis reintenta según su estrategia
      await servicio.api().setString('prueba', 'despues').catch(() => undefined);
      await esperar(500);
      expect(await servicio.api().getString('prueba')).toBe('despues');
      await servicio.stop();
      parar();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

if (!disponibles) {
  console.warn(
    '[pruebas] redis-server/redis-cli no están disponibles (PATH o REDIS_SERVER_BIN/REDIS_CLI_BIN): la prueba en vivo de reconexión queda PENDIENTE.',
  );
}
