import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { Logger } from '@framework/logger';

/**
 * Asegura el esquema de la base del bot en cada arranque: aplica las
 * migraciones pendientes con `prisma migrate deploy` (operación aditiva, no
 * destructiva y idempotente — crea las tablas que falten). Si la base no es
 * alcanzable o la migración falla, Ralph NO arranca con un esquema incierto.
 */
export function asegurarEsquema(appDir: string, url: string, logger?: Logger): void {
  const schema = join(appDir, 'prisma', 'schema.prisma');
  const ejecutar = (argumentos: string[]): { ok: boolean; salida: string } => {
    const resultado = spawnSync('npx', ['--no-install', 'prisma', ...argumentos, '--schema', schema], {
      cwd: appDir,
      shell: true,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url },
    });
    const salida = `${resultado.stdout ?? ''}${resultado.stderr ?? ''}`;
    return { ok: resultado.status === 0, salida };
  };

  const desplegar = ejecutar(['migrate', 'deploy']);
  if (!desplegar.ok) {
    const mensaje = `La aplicación de migraciones al arrancar falló (prisma migrate deploy):\n${desplegar.salida.slice(0, 2_000)}`;
    logger?.error(mensaje);
    throw new Error(mensaje);
  }
  const estado = ejecutar(['migrate', 'status']);
  logger?.info(
    `Esquema asegurado en el arranque (migrate deploy).${estado.salida.includes('up to date') ? ' Base sincronizada.' : ''}`,
  );
}
