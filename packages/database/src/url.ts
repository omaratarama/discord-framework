/** Verifica que una URL de conexión use el protocolo PostgreSQL. */
export function assertPostgresUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('La URL de PostgreSQL no es válida.');
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error("La URL de PostgreSQL debe usar el protocolo 'postgresql://' o 'postgres://'.");
  }
}

/** Añade (o sustituye) el parámetro `schema` de una URL de PostgreSQL. */
export function appendSchemaToPostgresUrl(url: string, schema?: string): string {
  const cleanSchema = schema?.trim();
  if (cleanSchema === undefined || cleanSchema === '') {
    return url;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('La URL de PostgreSQL no es válida y no se pudo aplicar el esquema de aislamiento.');
  }
  parsed.searchParams.set('schema', cleanSchema);
  return parsed.toString();
}

/** Describe una URL de PostgreSQL para registros sin exponer credenciales. */
export function describePostgresUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const database = parsed.pathname.startsWith('/') ? parsed.pathname.slice(1) : parsed.pathname;
    const schema = parsed.searchParams.get('schema');
    const parts = [`host '${parsed.host}'`];
    if (database !== '') {
      parts.push(`base '${database}'`);
    }
    if (schema !== null) {
      parts.push(`esquema '${schema}'`);
    }
    return parts.join(', ');
  } catch {
    return '(URL no analizable)';
  }
}
