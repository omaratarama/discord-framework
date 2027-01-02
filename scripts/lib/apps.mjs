import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Raíz del monorepo (carpeta que contiene package.json con los workspaces). */
export const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Descubre las aplicaciones bot registradas bajo apps/bots.
 * Una aplicación se registra declarando en su package.json:
 *   "framework": { "kind": "discord-bot", "display": "..." }
 */
export function discoverBotApps() {
  const botsDir = join(rootDir, 'apps', 'bots');
  if (!existsSync(botsDir)) {
    return [];
  }
  const entries = readdirSync(botsDir, { withFileTypes: true });
  const apps = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const dir = join(botsDir, entry.name);
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(pkgPath)) {
      continue;
    }
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (pkg.framework?.kind !== 'discord-bot') {
      continue;
    }
    const main = pkg.main ?? 'dist/index.js';
    apps.push({
      id: entry.name,
      display: pkg.framework.display ?? entry.name,
      dir,
      main,
      distEntry: join(dir, main),
    });
  }
  return apps;
}
