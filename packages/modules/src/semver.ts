import { ModuleDependencyError } from './errors';

/** Versión parcial o completa 'x', 'x.y', 'x.y.z' normalizada a tripleta. */
export function parsearVersion(version: string): [number, number, number] {
  const partes = version.split('.');
  if (partes.length > 3 || partes.some((parte) => !/^\d+$/.test(parte))) {
    throw new ModuleDependencyError(`Versión inválida: '${version}' (se esperaba x.y.z).`);
  }
  const [major, minor, patch] = partes.map((parte) => Number(parte));
  return [major ?? 0, minor ?? 0, patch ?? 0];
}

/** Comparación lexicográfica de tripletas: -1 | 0 | 1. */
export function compararVersiones(a: string, b: string): number {
  const [ma, mi, pa] = parsearVersion(a);
  const [mb, mib, pb] = parsearVersion(b);
  if (ma !== mb) {
    return ma < mb ? -1 : 1;
  }
  if (mi !== mib) {
    return mi < mib ? -1 : 1;
  }
  return pa === pb ? 0 : pa < pb ? -1 : 1;
}

/**
 * Comprueba si una versión satisface un rango. Rangos soportados: `*`,
 * exacta (`1.2.3`), `^` (misma major, >=), `~` (misma major.minor, >=) y los
 * comparadores `>=`, `>`, `<=`, `<`.
 */
export function versionSatisface(rango: string, version: string): boolean {
  const rangoLimpio = rango.trim();
  if (rangoLimpio === '' || rangoLimpio === '*') {
    return true;
  }
  const base = rangoLimpio.slice(1).trim();
  if (rangoLimpio.startsWith('^')) {
    const [rM, rMi, rP] = parsearVersion(base);
    const [vM] = parsearVersion(version);
    return vM === rM && compararVersiones(version, `${rM}.${rMi}.${rP}`) >= 0;
  }
  if (rangoLimpio.startsWith('~')) {
    const [rM, rMi, rP] = parsearVersion(base);
    const [vM, vMi] = parsearVersion(version);
    return vM === rM && vMi === rMi && compararVersiones(version, `${rM}.${rMi}.${rP}`) >= 0;
  }
  for (const operador of ['>=', '<=', '>', '<'] as const) {
    if (rangoLimpio.startsWith(operador)) {
      const comparacion = compararVersiones(version, rangoLimpio.slice(operador.length).trim());
      if (operador === '>=') {
        return comparacion >= 0;
      }
      if (operador === '<=') {
        return comparacion <= 0;
      }
      if (operador === '>') {
        return comparacion > 0;
      }
      return comparacion < 0;
    }
  }
  return compararVersiones(rangoLimpio, version) === 0;
}
