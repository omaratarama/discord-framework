import { describe, expect, it } from 'vitest';
import { createDatabaseService, type DatabaseClient } from '@framework/database';
import { createLogger, type Logger } from '@framework/logger';

/** Cliente de prueba que simula la interfaz mínima de un cliente Prisma. */
class ClienteSimulado implements DatabaseClient {
  conectado = false;
  consultas: string[] = [];

  async $connect(): Promise<void> {
    this.conectado = true;
  }

  async $disconnect(): Promise<void> {
    this.conectado = false;
  }

  async $queryRawUnsafe(query: string): Promise<unknown> {
    this.consultas.push(query);
    return 1;
  }

  async $transaction<T>(operation: (tx: unknown) => Promise<T>): Promise<T> {
    // Simula la transacción interactiva: el cliente recibido es el mismo.
    this.consultas.push('BEGIN');
    const resultado = await operation(this);
    this.consultas.push('COMMIT');
    return resultado;
  }
}

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

describe('DatabaseService', () => {
  it('conecta el cliente con la URL final (schema aplicado) y cierra al detener', async () => {
    const cliente = new ClienteSimulado();
    const urlsRecibidas: string[] = [];
    const servicio = createDatabaseService({
      url: 'postgresql://localhost:5432/bot_prueba',
      schema: 'principal',
      logger,
      createClient: (connectionUrl) => {
        urlsRecibidas.push(connectionUrl);
        return cliente;
      },
    });

    await servicio.start();
    expect(cliente.conectado).toBe(true);
    expect(urlsRecibidas[0]).toBe('postgresql://localhost:5432/bot_prueba?schema=principal');

    const salud = await servicio.health();
    expect(salud.healthy).toBe(true);
    expect(cliente.consultas).toContain('SELECT 1');

    await servicio.stop();
    expect(cliente.conectado).toBe(false);
  });

  it('expone el cliente tipado tras el arranque y rechaza usos inválidos', async () => {
    const servicio = createDatabaseService({
      url: 'postgresql://localhost:5432/bot_prueba',
      logger,
      createClient: () => new ClienteSimulado(),
    });
    expect(() => servicio.getClient()).toThrow('no está iniciado');
    await expect(servicio.stop()).rejects.toThrow('no está iniciado');

    await servicio.start();
    expect(servicio.getClient()).toBeInstanceOf(ClienteSimulado);
    await expect(servicio.start()).rejects.toThrow('ya está iniciado');

    await servicio.stop();
    expect(() => servicio.getClient()).toThrow('no está iniciado');
  });

  it('reporta salud incorrecta si la consulta falla', async () => {
    const clienteFalla: DatabaseClient = {
      $connect: async () => undefined,
      $disconnect: async () => undefined,
      $queryRawUnsafe: async () => {
        throw new Error('fallo simulado de red');
      },
      $transaction: async <T>(operation: (tx: unknown) => Promise<T>): Promise<T> => operation(clienteFalla),
    };
    const servicio = createDatabaseService({
      url: 'postgresql://localhost:5432/bot_prueba',
      logger,
      createClient: () => clienteFalla,
    });
    await servicio.start();
    const salud = await servicio.health();
    expect(salud.healthy).toBe(false);
    expect(salud.detail).toContain('fallo simulado');
    await servicio.stop();
  });
});
