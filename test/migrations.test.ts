import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { isTcpHostOpen } from './helpers/service-probe';

const raiz = process.cwd();
const postgresDisponible = await isTcpHostOpen('127.0.0.1', 5432);

/**
 * Sondeo de migraciones: si la base es alcanzable, aplica las pendientes con
 * `migrate deploy` (operación aditiva y no destructiva) y verifica el estado;
 * la existencia real de las tablas la prueban las pruebas en vivo del almacén
 * de permisos contra las mismas bases. Si no hay servicio, queda PENDIENTE.
 */
function sonarMigraciones(bot: string, url: string): string {
  const dir = join(raiz, 'apps', 'bots', bot);
  const schema = join(dir, 'prisma', 'schema.prisma');
  const ejecutar = (comando: string): string =>
    (spawnSync(comando, { shell: true, cwd: dir, env: { ...process.env, DATABASE_URL: url } }).output ?? '').toString();
  ejecutar(`npx --no-install prisma migrate deploy --schema "${schema}"`);
  return ejecutar(`npx --no-install prisma migrate status --schema "${schema}"`);
}

describe.skipIf(!postgresDisponible)('migraciones por aplicación (PostgreSQL real)', () => {
  it('ralph-bot: historial aplicado y estado sincronizado', () => {
    const salida = sonarMigraciones('ralph-bot', 'postgresql://bot:bot@127.0.0.1:5432/bot_ralph');
    expect(salida).toContain('Database schema is up to date');
  });

  it('ralph-bot tiene su historial con sus propios modelos de dominio', () => {
    const dir = join(raiz, 'apps', 'bots', 'ralph-bot', 'prisma', 'migrations');
    expect(existsSync(dir), 'ralph-bot/prisma/migrations').toBe(true);
    const carpetas = readdirSync(dir).filter((nombre) => nombre !== 'migration_lock.toml');
    expect(carpetas.length).toBeGreaterThanOrEqual(2); // moderación (F1) + protección y registro (F2).
    const migradas = carpetas.map((carpeta) => readFileSync(join(dir, carpeta, 'migration.sql'), 'utf8')).join('\n');
    expect(migradas).toContain('RalphGuildConfig');
    expect(migradas).toContain('RalphCase');
    expect(migradas).toContain('RalphAlert');
    expect(migradas).toContain('RalphEmergency');
    expect(migradas).toContain('Guild');
  });
});

if (!postgresDisponible) {
  console.warn('[pruebas] PostgreSQL no disponible: las pruebas de migraciones quedan PENDIENTES.');
}
