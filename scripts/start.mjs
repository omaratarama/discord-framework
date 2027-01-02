import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { discoverBotApps } from './lib/apps.mjs';

function parseArgs(argv) {
  const args = { app: process.env.APP, mode: 'serve', list: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--app') {
      args.app = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--app=')) {
      args.app = arg.slice('--app='.length);
    } else if (arg === '--mode') {
      args.mode = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--mode=')) {
      args.mode = arg.slice('--mode='.length);
    } else if (arg === '--list') {
      args.list = true;
    }
  }
  return args;
}

/** Selecciona la aplicación: argumento --app, variable APP, prompt interactivo o la primera. */
async function seleccionarApp(apps, preferida) {
  if (preferida) {
    const encontrada = apps.find((app) => app.id === preferida || app.dir.endsWith(preferida));
    if (!encontrada) {
      console.error(`No se encontró la aplicación '${preferida}'. Disponibles: ${apps.map((a) => a.id).join(', ')}`);
      process.exit(1);
    }
    return encontrada;
  }
  if (apps.length === 1) {
    return apps[0];
  }
  if (process.stdin.isTTY && process.stdout.isTTY) {
    console.log('Aplicaciones disponibles:');
    apps.forEach((app, index) => console.log(`  ${index + 1}. ${app.display} (${app.id})`));
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const respuesta = (await rl.question('Selecciona la aplicación a ejecutar [1]: ')).trim();
      const indice = respuesta === '' ? 0 : Number(respuesta) - 1;
      if (Number.isInteger(indice) && indice >= 0 && indice < apps.length) {
        return apps[indice];
      }
      const porId = apps.find((app) => app.id === respuesta);
      if (porId) {
        return porId;
      }
      console.error(`Selección inválida: '${respuesta}'.`);
      process.exit(1);
    } finally {
      rl.close();
    }
  }
  console.log(`Sin selección interactiva: se usa '${apps[0].id}'. Usa --app para elegir otra.`);
  return apps[0];
}

const args = parseArgs(process.argv.slice(2));
const apps = discoverBotApps();
if (apps.length === 0) {
  console.error('No hay aplicaciones bot registradas en apps/bots.');
  process.exit(1);
}

if (args.list) {
  console.log(apps.map((app) => `${app.id} -> ${app.main}`).join('\n'));
  process.exit(0);
}

if (!['serve', 'check'].includes(args.mode)) {
  console.error(`Modo inválido: '${args.mode}' (usa 'serve' o 'check').`);
  process.exit(1);
}

const app = await seleccionarApp(apps, args.app);
if (!existsSync(app.distEntry)) {
  console.error(`Falta la compilación de '${app.id}' (${app.distEntry}). Ejecuta antes: npm run build`);
  process.exit(1);
}

console.log(`Ejecutando '${app.display}' (${app.id}) en modo ${args.mode === 'check' ? 'comprobación' : 'servicio'}...`);
const requireApp = createRequire(app.distEntry);
const mod = requireApp(app.distEntry);
if (typeof mod.main !== 'function') {
  console.error(`La entrada de '${app.id}' no exporta la función main().`);
  process.exit(1);
}

try {
  await mod.main(args.mode);
} catch (error) {
  console.error(`La aplicación '${app.id}' falló:`, error);
  process.exit(1);
}
