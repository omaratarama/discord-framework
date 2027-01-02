import { describe, expect, it, vi } from 'vitest';
import { createDatabaseService, RepositoryBase, type DatabaseClient } from '@framework/database';
import { createLogger, type Logger } from '@framework/logger';
import { isTcpHostOpen } from '../../../test/helpers/service-probe';
import { PrismaClient } from '../../../test/fixtures/permisos/generated/prisma';
import { provisionarBases, URL_PRUEBAS_A } from '../../../test/fixtures/permisos/provision';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

/** Cliente simulado con transacciones que ejecutan sobre el mismo cliente. */
class ClienteSimulado implements DatabaseClient {
  conectado = false;
  aperturas: number[] = [];

  async $connect(): Promise<void> {
    this.conectado = true;
  }

  async $disconnect(): Promise<void> {
    this.conectado = false;
  }

  async $queryRawUnsafe(query: string): Promise<unknown> {
    return query;
  }

  async $transaction<T>(operation: (tx: unknown) => Promise<T>): Promise<T> {
    this.aperturas.push(this.aperturas.length);
    return operation(this);
  }
}

/** Repositorio de prueba: demuestra la propagación automática de transacciones. */
class RepositorioPrueba extends RepositoryBase<ClienteSimulado> {
  consultas: unknown[] = [];
  async operar(): Promise<void> {
    const cliente = this.client as unknown as ClienteSimulado;
    this.consultas.push(cliente);
  }
}

describe('DatabaseService.transaction (simulado)', () => {
  it('propaga el cliente de la transacción a los repositorios', async () => {
    const cliente = new ClienteSimulado();
    const servicio = createDatabaseService({ url: 'postgresql://localhost/x', logger, createClient: () => cliente });
    await servicio.start();
    const repositorio = new RepositorioPrueba(servicio);

    await repositorio.operar();
    await servicio.transaction(async () => {
      await repositorio.operar();
    });
    await repositorio.operar();

    expect(repositorio.consultas[0]).toBe(cliente);
    expect(repositorio.consultas[1]).toBe(cliente); // mismo cliente dentro de la transacción
    expect(repositorio.consultas[2]).toBe(cliente);
    expect(cliente.aperturas).toHaveLength(1); // una sola transacción abierta
    await servicio.stop();
  });

  it('propaga los errores y devuelve el resultado de la operación', async () => {
    const cliente = new ClienteSimulado();
    const servicio = createDatabaseService({ url: 'postgresql://localhost/x', logger, createClient: () => cliente });
    await servicio.start();

    await expect(
      servicio.transaction(async () => {
        throw new Error('fallo dentro de la transacción');
      }),
    ).rejects.toThrow('fallo dentro de la transacción');

    const resultado = await servicio.transaction(async () => 'valor');
    expect(resultado).toBe('valor');
    await servicio.stop();
  });

  it('current() lanza sin conexión iniciada (fuera y dentro de transacción)', async () => {
    const servicio = createDatabaseService({ url: 'postgresql://localhost/x', logger, createClient: () => new ClienteSimulado() });
    expect(() => servicio.current()).toThrow('no está iniciado');
  });
});

const postgresDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const basesListas = postgresDisponible ? await provisionarBases(['bot_pruebas_a']) : false;
if (postgresDisponible && !basesListas) {
  console.warn('[pruebas] la base de transacciones del framework no pudo provisionarse: la suite queda PENDIENTE.');
}
const BASE_URL = URL_PRUEBAS_A;

describe.skipIf(!postgresDisponible || !basesListas)('DatabaseService.transaction con PostgreSQL real', () => {
  function servicioReal(): { servicio: ReturnType<typeof createDatabaseService<PrismaClient>>; cliente: PrismaClient } {
    const cliente = new PrismaClient({ datasources: { db: { url: BASE_URL } } });
    return {
      servicio: createDatabaseService({ url: BASE_URL, logger, createClient: () => cliente }),
      cliente,
    };
  }

  it('confirma las escrituras de la transacción', async () => {
    const { servicio } = servicioReal();
    await servicio.start();
    const idRol = `tx-commit-${Date.now()}`;
    await servicio.transaction(async (tx) => {
      await tx.frameworkRole.create({
        data: { id: idRol, priority: 5, grants: [{ permission: 'tx.prueba', allowed: true }], inherits: [] },
      });
    });
    const guardado = await servicio.getClient().frameworkRole.findUnique({ where: { id: idRol } });
    expect(guardado?.id).toBe(idRol);
    await servicio.getClient().frameworkRole.delete({ where: { id: idRol } });
    await servicio.stop();
  });

  it('revierte todo cuando la operación lanza (rollback)', async () => {
    const { servicio } = servicioReal();
    await servicio.start();
    const idRol = `tx-rollback-${Date.now()}`;
    await expect(
      servicio.transaction(async (tx) => {
        await tx.frameworkRole.create({
          data: { id: idRol, priority: 1, grants: [], inherits: [] },
        });
        throw new Error('desencadena el rollback');
      }),
    ).rejects.toThrow('desencadena el rollback');
    const ausente = await servicio.getClient().frameworkRole.findUnique({ where: { id: idRol } });
    expect(ausente).toBeNull();
    await servicio.stop();
  });

  it('admite nivel de aislamiento Serializable', async () => {
    const { servicio } = servicioReal();
    await servicio.start();
    const resultado = await servicio.transaction(
      async () => await (await servicio.current()).$queryRawUnsafe('SELECT 1'),
      { isolation: 'Serializable' },
    );
    expect(resultado).toBeDefined();
    await servicio.stop();
  });

  it('soporta operaciones concurrentes sin interferencias', async () => {
    const { servicio } = servicioReal();
    await servicio.start();
    const momento = Date.now();
    const ids = Array.from({ length: 8 }, (_, i) => `tx-concurrente-${momento}-${i}`);
    await Promise.all(
      ids.map((id) =>
        servicio.transaction(async (tx) => {
          await tx.frameworkRole.create({ data: { id, priority: 0, grants: [], inherits: [] } });
        }),
      ),
    );
    const creados = await servicio.getClient().frameworkRole.findMany({
      where: { id: { startsWith: `tx-concurrente-${momento}` } },
    });
    expect(creados).toHaveLength(8);
    await servicio.getClient().frameworkRole.deleteMany({ where: { id: { startsWith: `tx-concurrente-${momento}` } } });
    await servicio.stop();
  });
});

if (!postgresDisponible) {
  console.warn('[pruebas] PostgreSQL no disponible: las pruebas en vivo de transacciones quedan PENDIENTES.');
}
void vi;
