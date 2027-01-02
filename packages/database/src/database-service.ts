import { AsyncLocalStorage } from 'node:async_hooks';
import { errorMessage, type HealthReport, type ServiceLifecycle } from '@framework/shared';
import { appendSchemaToPostgresUrl, assertPostgresUrl, describePostgresUrl } from './url';
import type { DatabaseClient, DatabaseServiceConfig, TransactionClient, TransactionOptions } from './types';

/**
 * Gestiona el ciclo de vida de un cliente Prisma de la aplicación:
 * conexión, desconexión, comprobación de salud y transacciones interactivas
 * con propagación automática del contexto transaccional (AsyncLocalStorage):
 * cualquier repositorio invocado dentro de `transaction()` reutiliza el mismo
 * cliente de la transacción, sin abrir conexiones adicionales.
 */
export class DatabaseService<C extends DatabaseClient> implements ServiceLifecycle {
  private client: C | undefined;
  private readonly transaccionActiva = new AsyncLocalStorage<unknown>();

  constructor(private readonly config: DatabaseServiceConfig<C>) {}

  async start(): Promise<void> {
    if (this.client !== undefined) {
      throw new Error('El servicio de base de datos ya está iniciado.');
    }
    const connectionUrl = appendSchemaToPostgresUrl(this.config.url, this.config.schema);
    assertPostgresUrl(connectionUrl);
    this.config.logger.info(`Conectando a PostgreSQL (${describePostgresUrl(connectionUrl)})...`);
    const client = this.config.createClient(connectionUrl);
    try {
      await client.$connect();
    } catch (error) {
      throw new Error(`No se pudo conectar a PostgreSQL: ${errorMessage(error)}`);
    }
    this.client = client;
    this.config.logger.info('Conexión a PostgreSQL establecida.');
  }

  async stop(): Promise<void> {
    const client = this.client;
    if (client === undefined) {
      throw new Error('El servicio de base de datos no está iniciado.');
    }
    this.client = undefined;
    await client.$disconnect();
    this.config.logger.info('Conexión a PostgreSQL cerrada.');
  }

  async health(): Promise<HealthReport> {
    const client = this.client;
    if (client === undefined) {
      return { healthy: false, detail: 'sin conexión' };
    }
    try {
      await client.$queryRawUnsafe('SELECT 1');
      return { healthy: true, detail: 'SELECT 1 ejecutado correctamente' };
    } catch (error) {
      return { healthy: false, detail: errorMessage(error) };
    }
  }

  /** Cliente Prisma tipado de la aplicación; lanza si el servicio no está iniciado. */
  getClient(): C {
    if (this.client === undefined) {
      throw new Error('El servicio de base de datos no está iniciado.');
    }
    return this.client;
  }

  /**
   * Ejecuta una transacción interactiva: Prisma confirma al resolver y
   * deshace todo si la operación lanza (los errores se propagan al llamador).
   * El cliente de la transacción se propaga como contexto, de modo que los
   * repositorios que consulten `current()` dentro de ella reutilicen el mismo
   * cliente sin crear conexiones adicionales.
   */
  async transaction<T>(operation: (tx: TransactionClient<C>) => Promise<T>, options?: TransactionOptions): Promise<T> {
    const client = this.getClient();
    const aislamiento = options?.isolation !== undefined ? { isolationLevel: options.isolation } : undefined;
    const ejecutar = async (tx: unknown): Promise<T> =>
      this.transaccionActiva.run(tx, () => operation(tx as unknown as TransactionClient<C>));
    return await client.$transaction(ejecutar, aislamiento);
  }

  /**
   * Cliente vigente: el de la transacción activa (si la llamada se originó
   * dentro de `transaction()`) o el cliente base. Es la vía recomendada para
   * los repositorios, que así participan en transacciones sin acoplarse a ellas.
   */
  current(): C | TransactionClient<C> {
    const tx = this.transaccionActiva.getStore();
    // Un único punto de adaptación: el almacén guarda el cliente de transacción
    // tal como lo entrega Prisma y se restituye al tipo paramétrico del bot.
    return (tx ?? this.getClient()) as C | TransactionClient<C>;
  }
}

/** Crea un servicio de base de datos gestionado por el framework. */
export function createDatabaseService<C extends DatabaseClient>(
  config: DatabaseServiceConfig<C>,
): DatabaseService<C> {
  return new DatabaseService(config);
}
