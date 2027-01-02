import { ModuleDependencyError } from './errors';
import { versionSatisface } from './semver';
import type { ModuleDependency, ModuleEntry } from './types';

const VISITANDO = 1;
const VISITADO = 2;

/**
 * Resuelve el orden de instalación de los módulos activados de un bot:
 * dependencias obligatorias antes que dependientes, detección de ciclos,
 * dependencias inexistentes y versiones incompatibles, con diagnósticos
 * claros. Las dependencias opcionales ausentes se omiten sin error.
 */
export function resolveModules(entries: readonly ModuleEntry[]): readonly ModuleEntry[] {
  const activos = entries.filter((entrada) => entrada.enabled !== false);
  const porId = new Map(activos.map((entrada) => [entrada.module.id, entrada]));
  const dependenciasPorId = new Map<string, readonly ModuleDependency[]>(
    activos.map((entrada) => [entrada.module.id, entrada.module.dependencies ?? []]),
  );

  for (const entrada of activos) {
    for (const dependencia of entrada.module.dependencies ?? []) {
      if (dependencia.optional === true && !porId.has(dependencia.id)) {
        continue;
      }
      const proveedora = porId.get(dependencia.id);
      if (proveedora === undefined) {
        throw new ModuleDependencyError(
          `El módulo '${entrada.module.id}' requiere '${dependencia.id}', que no está activado en este bot.`,
        );
      }
      if (
        dependencia.version !== undefined &&
        !versionSatisface(dependencia.version, proveedora.module.version)
      ) {
        throw new ModuleDependencyError(
          `El módulo '${entrada.module.id}' requiere '${dependencia.id}' en el rango '${dependencia.version}' ` +
            `pero la versión activada es '${proveedora.module.version}'.`,
        );
      }
    }
  }

  const orden: ModuleEntry[] = [];
  const marcas = new Map<string, number>();
  const ruta: string[] = [];

  const visitar = (id: string): void => {
    const marca = marcas.get(id);
    if (marca === VISITADO) {
      return;
    }
    if (marca === VISITANDO) {
      const ciclo = [...ruta.slice(ruta.indexOf(id)), id].join(' -> ');
      throw new ModuleDependencyError(`Dependencias circulares detectadas: ${ciclo}.`);
    }
    marcas.set(id, VISITANDO);
    ruta.push(id);
    for (const dependencia of dependenciasPorId.get(id) ?? []) {
      if (dependencia.optional === true && !porId.has(dependencia.id)) {
        continue;
      }
      visitar(dependencia.id);
    }
    ruta.pop();
    marcas.set(id, VISITADO);
    const entrada = porId.get(id);
    if (entrada !== undefined) {
      orden.push(entrada);
    }
  };

  for (const entrada of activos) {
    visitar(entrada.module.id);
  }
  return orden;
}
