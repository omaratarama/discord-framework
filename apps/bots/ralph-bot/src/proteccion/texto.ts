/**
 * Normalización y similitud de texto para los detectores de protección.
 * Objetivo: comparar contenido de forma robusta (mayúsculas, espacios,
 * diacríticos y caracteres invisibles) sin provocar bloqueos excesivos.
 */

/** Caracteres de ancho cero y de composición que se eliminan antes de comparar. */
const INVISIBLES = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
const COMBINANTES = /[\u0300-\u036F]/g;

/** Normaliza un texto para comparación: minúsculas, sin invisibles ni diacríticos, espacios colapsados. */
export function normalizarTexto(texto: string): string {
  const descompuesto = texto.normalize('NFD');
  return descompuesto
    .replace(COMBINANTES, '')
    .replace(INVISIBLES, '')
    .toLowerCase()
    .replace(/[\s\u00A0]+/g, ' ')
    .trim();
}

/** Divide el texto normalizado en palabras (tokens alfanuméricos). */
export function palabrasDe(textoNormalizado: string): readonly string[] {
  return textoNormalizado.split(/[^a-z0-9ñç_]+/i).filter((p) => p !== '');
}

/** Bigramas de caracteres para la similitud. */
function bigramas(texto: string): Set<string> {
  const conjunto = new Set<string>();
  const limpio = ` ${texto} `;
  for (let i = 0; i < limpio.length - 1; i += 1) {
    conjunto.add(limpio.slice(i, i + 2));
  }
  return conjunto;
}

/** Coeficiente de Dice sobre bigramas: 1 = idénticos, 0 = sin relación. */
export function similitud(a: string, b: string): number {
  if (a === b) {
    return 1;
  }
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }
  const ga = bigramas(a);
  const gb = bigramas(b);
  let comunes = 0;
  for (const g of ga) {
    if (gb.has(g)) {
      comunes += 1;
    }
  }
  return (2 * comunes) / (ga.size + gb.size);
}

/** Huella de contenido para las ventanas de repetición (texto normalizado). */
export function huellaDe(contenido: string): string {
  return normalizarTexto(contenido);
}

/** Extrae las URLs de un texto (sin romper con enlaces malformados). */
export function urlsDe(texto: string): readonly URL[] {
  const encontradas: URL[] = [];
  for (const cruda of texto.match(/https?:\/\/[^\s<>"]+/gi) ?? []) {
    try {
      encontradas.push(new URL(cruda));
    } catch {
      // Enlace malformado: se ignora como URL (no puede evaluarse el dominio).
    }
  }
  return encontradas;
}

/** Códigos de invitación de Discord presentes en un texto. */
export function invitacionesDe(texto: string): readonly string[] {
  const codigos: string[] = [];
  for (const coincidencia of texto.matchAll(/(?:discord\.gg|discord(?:app)?\.com\/invite)\/([a-zA-Z0-9-]+)/gi)) {
    const codigo = coincidencia[1];
    if (codigo !== undefined) {
      codigos.push(codigo);
    }
  }
  return codigos;
}

/** ¿El host coincide con el dominio o un subdominio de él? */
export function dominioPertenece(host: string, dominio: string): boolean {
  const hostLimpio = host.toLowerCase();
  const dominioLimpio = dominio.toLowerCase();
  return hostLimpio === dominioLimpio || hostLimpio.endsWith(`.${dominioLimpio}`);
}
