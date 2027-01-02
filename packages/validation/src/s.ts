import { boolean, custom, enum_, number, string } from './data-builders';
import { array, object } from './data-compound';

/**
 * Espacio de nombres de validación de datos (entradas no confiables):
 * `s.object({ nombre: s.string(), etiquetas: s.array(s.string()) })`.
 * Difiere de los campos de entorno (`string()`, `url()` de la raíz del
 * paquete), que validan `process.env` de tipo cadena.
 */
export const s = {
  string,
  number,
  boolean,
  enum: enum_,
  custom,
  array,
  object,
};
