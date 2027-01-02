import type { DatabaseService, Logger, CacheApi } from '@framework/core';
import type { PrismaClient } from './generated/prisma';
import { RepositorioCasos } from './persistencia/repositorio-casos';
import { RepositorioConfig } from './persistencia/repositorio-config';
import { RepositorioAlertas } from './persistencia/repositorio-alertas';
import { RepositorioEmergencia } from './persistencia/repositorio-emergencia';
import { VentanasProteccion } from './proteccion/ventanas';
import type { ProveedorPermisosRalph } from './proveedor-permisos';

/** Dependencias compartidas de Ralph, instaladas por las fábricas del bot. */
export interface DependenciasRalph {
  readonly database: DatabaseService<PrismaClient>;
  readonly reposCasos: RepositorioCasos;
  readonly reposConfig: RepositorioConfig;
  readonly reposAlertas: RepositorioAlertas;
  readonly reposEmergencia: RepositorioEmergencia;
  readonly ventanas: VentanasProteccion;
  readonly proveedor: ProveedorPermisosRalph;
  readonly logger: Logger;
  readonly cache: CacheApi | undefined;
}

let instaladas: DependenciasRalph | undefined;

/** Instala las dependencias (fábricas de servicios/permisos del arranque). */
export function instalarDependencias(deps: DependenciasRalph): void {
  instaladas = deps;
}

/** Dependencias vigentes; lanza si el bot no está arrancado. */
export function dependencias(): DependenciasRalph {
  if (instaladas === undefined) {
    throw new Error('Las dependencias de Ralph aún no están instaladas: el bot no está arrancado.');
  }
  return instaladas;
}
