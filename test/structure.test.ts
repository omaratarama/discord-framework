import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Las pruebas se ejecutan desde la raíz del monorepo (npm test / npx vitest).
const raiz = process.cwd();
const requireDesdeRaiz = createRequire(join(raiz, 'package.json'));
const paquetes = [
  'shared',
  'validation',
  'logger',
  'permissions',
  'middleware',
  'interactions',
  'events',
  'commands',
  'database',
  'cache',
  'modules',
  'core',
] as const;

interface PkgJson {
  dependencies?: Record<string, string>;
  workspaces?: string[];
  framework?: { kind?: string };
}

function leerPkg(ruta: string): PkgJson {
  return JSON.parse(readFileSync(ruta, 'utf8')) as PkgJson;
}

function dependenciasFramework(paquete: string): string[] {
  const pkg = leerPkg(join(raiz, 'packages', paquete, 'package.json'));
  return Object.keys(pkg.dependencies ?? {})
    .filter((dep) => dep.startsWith('@framework/'))
    .map((dep) => dep.replace('@framework/', ''));
}

describe('estructura del monorepo', () => {
  it('declara workspaces para paquetes y bots', () => {
    const pkg = leerPkg(join(raiz, 'package.json'));
    expect(pkg.workspaces).toContain('packages/*');
    expect(pkg.workspaces).toContain('apps/bots/*');
  });

  it('separa aplicaciones de paquetes', () => {
    for (const paquete of paquetes) {
      expect(existsSync(join(raiz, 'packages', paquete, 'package.json')), `packages/${paquete}`).toBe(true);
    }
    for (const app of ['ralph-bot']) {
      expect(existsSync(join(raiz, 'apps', 'bots', app, 'package.json')), `apps/bots/${app}`).toBe(true);
    }
  });

  it('reserva espacio para dashboard y api sin crear paquetes vacíos', () => {
    expect(existsSync(join(raiz, 'apps', 'dashboard', 'README.md'))).toBe(true);
    expect(existsSync(join(raiz, 'apps', 'api', 'README.md'))).toBe(true);
    expect(existsSync(join(raiz, 'apps', 'dashboard', 'package.json'))).toBe(false);
    expect(existsSync(join(raiz, 'apps', 'api', 'package.json'))).toBe(false);
  });

  it('resuelve cada paquete del framework desde la raíz', () => {
    for (const paquete of paquetes) {
      const ruta = requireDesdeRaiz.resolve(`@framework/${paquete}`);
      expect(ruta, `@framework/${paquete}`).toContain(join('packages', paquete));
    }
  });

  it('importa la API pública de cada paquete sin errores', () => {
    expect(typeof requireDesdeRaiz('@framework/core').createBot).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').runBot).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').defineCommand).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').defineEvent).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').defineButtonHandler).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').defineRole).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').defineMiddleware).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').s).toBe('object');
    expect(typeof requireDesdeRaiz('@framework/validation').object).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/logger').createLogger).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/database').createDatabaseService).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/cache').createCacheService).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/shared').readEnvFile).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/commands').defineCommand).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/commands').createCommandRegistry).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/events').defineEvent).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/events').createEventManager).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/interactions').createInteractionRouter).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/interactions').buildCustomId).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/interactions').createResponder).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/permissions').createPermissionManager).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/permissions').createMemoryPermissionProvider).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/middleware').createMiddlewareChain).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/modules').defineModule).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/modules').createModuleManager).toBe('function');
    expect(typeof requireDesdeRaiz('@framework/core').defineModule).toBe('function');
  });

  it('aplica TypeScript estricto en la configuración base', () => {
    const base = JSON.parse(readFileSync(join(raiz, 'tsconfig.base.json'), 'utf8')) as {
      compilerOptions: Record<string, unknown>;
    };
    const opciones = base.compilerOptions;
    if (opciones === undefined) {
      throw new Error('tsconfig.base.json sin compilerOptions');
    }
    expect(opciones['strict']).toBe(true);
    expect(opciones['noUncheckedIndexedAccess']).toBe(true);
    expect(opciones['module']).toBe('commonjs');
    expect(opciones['target']).toBe('ES2022');
  });

  it('mantiene dependencias acíclicas entre paquetes', () => {
    // Nadie depende del núcleo; los paquetes base solo de shared/logger;
    // commands reutiliza el responder de interactions.
    for (const paquete of paquetes) {
      expect(dependenciasFramework(paquete), `@framework/core no debe ser dependencia de ${paquete}`).not.toContain(
        'core',
      );
    }
    expect(dependenciasFramework('shared')).toEqual([]);
    expect(dependenciasFramework('validation')).toEqual([]);
    expect(dependenciasFramework('logger')).toEqual([]);
    expect(dependenciasFramework('permissions').sort()).toEqual(['logger', 'shared']);
    expect(dependenciasFramework('middleware')).toEqual(['logger']);
    expect(dependenciasFramework('interactions').sort()).toEqual(['limits', 'logger', 'middleware', 'permissions', 'shared'].sort());
    expect(dependenciasFramework('events').sort()).toEqual(['logger', 'shared']);
    expect(dependenciasFramework('commands').sort()).toEqual(
      ['interactions', 'limits', 'logger', 'middleware', 'permissions', 'shared'].sort(),
    );
    expect(dependenciasFramework('interactions').sort()).toEqual(
      ['limits', 'logger', 'middleware', 'permissions', 'shared'].sort(),
    );
    expect(dependenciasFramework('database').sort()).toEqual(['logger', 'permissions', 'shared']);
    expect(dependenciasFramework('cache').sort()).toEqual(['logger', 'shared']);
    expect(dependenciasFramework('metrics')).toEqual([]);
    expect(dependenciasFramework('limits').sort()).toEqual(['logger', 'middleware', 'shared'].sort());
    expect(dependenciasFramework('scheduler').sort()).toEqual(['logger', 'shared']);
    expect(dependenciasFramework('modules').sort()).toEqual(
      [
        'cache',
        'commands',
        'database',
        'events',
        'interactions',
        'limits',
        'logger',
        'metrics',
        'middleware',
        'permissions',
        'scheduler',
        'shared',
        'validation',
      ].sort(),
    );
    expect(dependenciasFramework('core').sort()).toEqual(
      [
        'cache',
        'commands',
        'database',
        'events',
        'interactions',
        'limits',
        'logger',
        'metrics',
        'middleware',
        'modules',
        'permissions',
        'scheduler',
        'shared',
        'validation',
      ].sort(),
    );
  });

  it('cada bot declara .env.example y consume el framework', () => {
    for (const app of ['ralph-bot']) {
      expect(existsSync(join(raiz, 'apps', 'bots', app, '.env.example')), `${app}/.env.example`).toBe(true);
      const pkg = leerPkg(join(raiz, 'apps', 'bots', app, 'package.json'));
      expect(pkg.dependencies?.['@framework/core']).toBeDefined();
      expect(pkg.dependencies?.['discord.js']).toBeDefined();
      expect(pkg.framework?.kind).toBe('discord-bot');
    }
  });

  it('ignora secretos y artefactos en git', () => {
    const gitignore = readFileSync(join(raiz, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.env');
    expect(gitignore).toContain('node_modules');
    expect(gitignore).toContain('**/src/generated');
  });
});
