import type { DatabaseService } from './database-service';
import type { DatabaseClient, TransactionClient } from './types';

/**
 * Base para repositorios de aplicación: separa el acceso a datos de la lógica
 * de negocio y mantiene tipado fuerte contra el cliente Prisma del bot.
 *
 * Los repositorios leen `this.client`, que devuelve el cliente de la
 * transacción activa cuando la llamada se originó dentro de
 * `database.transaction()` (propagación automática por AsyncLocalStorage) o el
 * cliente base en cualquier otro caso: participan en transacciones existentes
 * sin crear conexiones nuevas y sin acoplarse a Prisma más allá de sus modelos.
 */
export abstract class RepositoryBase<C extends DatabaseClient> {
  constructor(protected readonly database: DatabaseService<C>) {}

  /** Cliente vigente: transacción activa o cliente base del bot. */
  protected get client(): C | TransactionClient<C> {
    return this.database.current();
  }
}
