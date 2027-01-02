import type { Logger } from '@framework/logger';

/** Niveles de aislamiento soportados por Prisma en PostgreSQL. */
export type IsolationLevel = 'ReadCommitted' | 'RepeatableRead' | 'Serializable';

/** Opciones de una transacción interactiva. */
export interface TransactionOptions {
  readonly isolation?: IsolationLevel;
}

/**
 * Interfaz mínima que debe satisfacer un cliente Prisma generado por una aplicación.
 * Las apps generan su cliente en `src/generated/prisma` y lo pasan al servicio.
 */
export interface DatabaseClient {
  $connect(): Promise<void>;
  $disconnect(): Promise<void>;
  $queryRawUnsafe(query: string): Promise<unknown>;
  /**
   * Transacción interactiva: recibe el cliente restringido de la transacción
   * y devuelve su resultado. El rollback es automático ante error.
   */
  $transaction<T>(operation: (tx: unknown) => Promise<T>, options?: TransactionIsolationInput): Promise<T>;
}

/** Argumento de aislamiento tal como lo acepta Prisma. */
export interface TransactionIsolationInput {
  readonly isolationLevel?: IsolationLevel;
}

/**
 * Cliente disponible dentro de una transacción: no permite abrir conexiones
 * o transacciones adicionales (evita transacciones anidadas accidentales).
 */
export type TransactionClient<C extends DatabaseClient> = Omit<
  C,
  '$connect' | '$disconnect' | '$transaction'
>;

export interface DatabaseServiceConfig<C extends DatabaseClient> {
  /** Fábrica del cliente Prisma de la aplicación; recibe la URL de conexión final. */
  readonly createClient: (connectionUrl: string) => C;
  /** URL de PostgreSQL (puede incluir parámetros adicionales). */
  readonly url: string;
  /**
   * Esquema de PostgreSQL a usar cuando varios bots comparten una misma base de datos.
   * Si la URL ya contiene `?schema=`, este valor lo sustituye.
   */
  readonly schema?: string;
  readonly logger: Logger;
}
