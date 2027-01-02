import { existsSync, statSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { discoverBotApps, rootDir } from './lib/apps.mjs';

const forzar = process.argv.includes('--force');

/** Genera el cliente Prisma de una aplicación cuando su esquema cambió. */
function generarClientePrisma(app) {
  const schema = join(app.dir, 'prisma', 'schema.prisma');
  const generated = join(app.dir, 'src', 'generated', 'prisma');
  if (!existsSync(schema)) {
    return false;
  }
  const marker = join(generated, 'index.js');
  if (!forzar && existsSync(marker) && statSync(schema).mtimeMs < statSync(marker).mtimeMs) {
    return false;
  }
  console.log(`Generando cliente Prisma de '${app.id}'...`);
  // npx resuelve el binario local del bot (devDependency) sin depender del PATH
  // heredado de npm run: el script también funciona invocado directamente.
  const result = spawnSync(`npx --no-install prisma generate --schema "${schema}"`, {
    stdio: 'inherit',
    shell: true,
    cwd: app.dir,
  });
  if (result.status !== 0) {
    throw new Error(`La generación del cliente Prisma de '${app.id}' falló.`);
  }
  return true;
}

function compilarTypeScript() {
  const result = spawnSync(`npx --no-install tsc -b "${join(rootDir, 'tsconfig.json')}"`, {
    stdio: 'inherit',
    shell: true,
    cwd: rootDir,
  });
  if (result.status !== 0) {
    throw new Error('La compilación de TypeScript falló.');
  }
}

/** Copia el cliente generado al dist de cada aplicación (módulos y motor). */
function copiarClientesGenerados(apps) {
  for (const app of apps) {
    const generated = join(app.dir, 'src', 'generated', 'prisma');
    if (!existsSync(generated)) {
      continue;
    }
    cpSync(generated, join(app.dir, 'dist', 'generated', 'prisma'), { recursive: true });
  }
}

const apps = discoverBotApps();
if (apps.length === 0) {
  console.error('No se encontraron aplicaciones bot en apps/bots.');
  process.exit(1);
}
const regenerados = apps.map(generarClientePrisma).filter(Boolean).length;
generarClientePruebasFramework(forzar);
compilarTypeScript();
copiarClientesGenerados(apps);
console.log(`Compilación completa: ${apps.length} aplicación(es), ${regenerados} cliente(s) Prisma regenerado(s).`);

/** Genera el cliente Prisma de la ruina de pruebas del framework (permisos). */
function generarClientePruebasFramework(forzar) {
  const schema = join(rootDir, 'test', 'fixtures', 'permisos', 'schema.prisma');
  if (!existsSync(schema)) {
    return;
  }
  const generated = join(rootDir, 'test', 'fixtures', 'permisos', 'generated', 'prisma');
  const marker = join(generated, 'index.js');
  if (!forzar && existsSync(marker) && statSync(schema).mtimeMs < statSync(marker).mtimeMs) {
    return;
  }
  console.log('Generando cliente Prisma de pruebas del framework...');
  const result = spawnSync(`npx --no-install prisma generate --schema "${schema}"`, {
    stdio: 'inherit',
    shell: true,
    cwd: rootDir,
  });
  if (result.status !== 0) {
    throw new Error('La generación del cliente de pruebas del framework falló.');
  }
}
