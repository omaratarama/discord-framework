import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { isTcpHostOpen } from '../../helpers/service-probe';
import { PrismaClient } from './generated/prisma';

/**
 * Provisión de las bases de prueba del framework (fragmento de permisos):
 * crea las bases si no existen y aplica el esquema con `prisma db push`
 * (idempotente). Si el rol no puede crear bases o el esquema no se aplica,
 * devuelve false y las pruebas correspondientes quedan PENDIENTES.
 */
export const URL_PRUEBAS_A = 'postgresql://bot:bot@127.0.0.1:5432/bot_pruebas_a';
export const URL_PRUEBAS_B = 'postgresql://bot:bot@127.0.0.1:5432/bot_pruebas_b';

async function crearBaseSiFalta(nombre: string): Promise<void> {
  const cliente = new PrismaClient({ datasources: { db: { url: 'postgresql://bot:bot@127.0.0.1:5432/postgres' } } });
  try {
    const existentes = (await cliente.$queryRawUnsafe(`SELECT datname FROM pg_database WHERE datname = '${nombre}'`)) as { datname: string }[];
    if (existentes.length === 0) {
      await cliente.$executeRawUnsafe(`CREATE DATABASE "${nombre}"`);
    }
  } finally {
    await cliente.$disconnect();
  }
}

/** ¿Están las tablas del fragmento en la base indicada? */
async function tablasPresentes(url: string): Promise<boolean> {
  const cliente = new PrismaClient({ datasources: { db: { url } } });
  try {
    const filas = (await cliente.$queryRawUnsafe('SELECT to_regclass(\'public."FrameworkRole"\')::text AS tabla')) as { tabla: string | null }[];
    return filas[0]?.tabla != null;
  } catch {
    return false;
  } finally {
    await cliente.$disconnect();
  }
}

/** Aplica el esquema (idempotente) y verifica las tablas resultantes. */
async function aplicarEsquema(url: string): Promise<boolean> {
  const schema = join(process.cwd(), 'test', 'fixtures', 'permisos', 'schema.prisma');
  const resultado = spawnSync(`npx --no-install prisma db push --schema "${schema}" --skip-generate`, {
    shell: true,
    encoding: 'utf8',
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: url },
  });
  if (resultado.status !== 0) {
    // Puede ser una carrera con otra prueba empujando el mismo esquema: se
    // verifica si las tablas quedaron creadas de todos modos.
    console.warn(`[pruebas] prisma db push advirtió en '${url}': ${String(resultado.stderr).slice(0, 160)}`);
  }
  return tablasPresentes(url);
}

/** Provisión tolerante a carreras entre pruebas paralelas. */
export async function provisionarBases(nombres: readonly string[]): Promise<boolean> {
  if (!(await isTcpHostOpen('127.0.0.1', 5432))) {
    return false;
  }
  try {
    for (const nombre of nombres) {
      await crearBaseSiFalta(nombre);
    }
  } catch (error) {
    console.warn(`[pruebas] no se pudieron crear las bases de prueba del framework: ${String(error)}`);
    return false;
  }
  const urls = new Map<string, string>([
    ['bot_pruebas_a', URL_PRUEBAS_A],
    ['bot_pruebas_b', URL_PRUEBAS_B],
  ]);
  const resultados = await Promise.all(
    nombres.map(async (nombre) => {
      const url = urls.get(nombre);
      return url !== undefined ? aplicarEsquema(url) : false;
    }),
  );
  return resultados.every((ok) => ok);
}
