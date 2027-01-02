import { describe, expect, it } from 'vitest';
import { createDatabaseService, createPrismaPermissionStore } from '@framework/database';
import { defineRole } from '@framework/permissions';
import { createLogger, type Logger } from '@framework/logger';
import { isTcpHostOpen } from '../../../test/helpers/service-probe';
import { PrismaClient } from '../../../test/fixtures/permisos/generated/prisma';
import { provisionarBases, URL_PRUEBAS_A, URL_PRUEBAS_B } from '../../../test/fixtures/permisos/provision';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const postgresDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const basesListas = postgresDisponible ? await provisionarBases(['bot_pruebas_a', 'bot_pruebas_b']) : false;
if (postgresDisponible && !basesListas) {
  console.warn('[pruebas] las bases de permisos del framework no pudieron provisionarse: la suite queda PENDIENTE.');
}
const URL_PRINCIPAL = URL_PRUEBAS_A;
const URL_SECUNDARIO = URL_PRUEBAS_B;
const PrismaSecundario = PrismaClient;

describe.skipIf(!postgresDisponible || !basesListas)('PrismaPermissionStore con PostgreSQL real', () => {
  it('guarda y consulta roles con herencia, prioridad y denegaciones', async () => {
    const cliente = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const servicio = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => cliente });
    await servicio.start();
    const store = createPrismaPermissionStore({ database: servicio, logger });
    const momento = `rol-${Date.now()}`;

    await store.saveRole(defineRole({ id: `${momento}-base`, permissions: ['a.b'] }));
    await store.saveRole(
      defineRole({
        id: `${momento}-mod`,
        permissions: ['mod.ban', { permission: 'mod.kick', allowed: false }],
        inherits: [`${momento}-base`],
        priority: 20,
      }),
    );
    const roles = await store.listRoles();
    const mod = roles.find((rol) => rol.id === `${momento}-mod`);
    expect(mod?.priority).toBe(20);
    expect(mod?.inherits).toEqual([`${momento}-base`]);
    expect(mod?.permissions).toEqual(
      expect.arrayContaining([
        { permission: 'mod.ban', allowed: true },
        { permission: 'mod.kick', allowed: false },
      ]),
    );
    await store.deleteRole(`${momento}-base`);
    await store.deleteRole(`${momento}-mod`);
    expect((await store.listRoles()).some((rol) => rol.id === `${momento}-mod`)).toBe(false);
    await servicio.stop();
  });

  it('asignaciones y concesiones por usuario con ámbito de servidor', async () => {
    const cliente = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const servicio = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => cliente });
    await servicio.start();
    const store = createPrismaPermissionStore({ database: servicio, logger });
    const usuario = `usuario-${Date.now()}`;

    await store.saveAssignment({ userId: usuario, roleId: 'rol-global' });
    await store.saveAssignment({ userId: usuario, roleId: 'rol-servidor', guildId: 'g1' });
    await store.saveUserGrant({ userId: usuario, permission: 'directo.si', allowed: true });
    await store.saveUserGrant({ userId: usuario, permission: 'directo.no', allowed: false, guildId: 'g1' });

    const global = await store.listUserGrants({ userId: usuario, guildId: null });
    const enG1 = await store.listUserGrants({ userId: usuario, guildId: 'g1' });
    const enG2 = await store.listUserGrants({ userId: usuario, guildId: 'g2' });
    expect(global).toEqual(
      expect.arrayContaining([
        { permission: 'role:rol-global', allowed: true },
        { permission: 'directo.si', allowed: true },
      ]),
    );
    expect(global).not.toContainEqual({ permission: 'role:rol-servidor', allowed: true });
    expect(enG1).toEqual(
      expect.arrayContaining([
        { permission: 'role:rol-global', allowed: true },
        { permission: 'role:rol-servidor', allowed: true },
        { permission: 'directo.si', allowed: true },
        { permission: 'directo.no', allowed: false },
      ]),
    );
    expect(enG2).toEqual([{ permission: 'role:rol-global', allowed: true }, { permission: 'directo.si', allowed: true }]);

    // Revocación.
    await store.deleteAssignment({ userId: usuario, roleId: 'rol-global' });
    await store.deleteUserGrant({ userId: usuario, permission: 'directo.si' } as { userId: string; permission: string });
    const trasRevocar = await store.listUserGrants({ userId: usuario, guildId: null });
    expect(trasRevocar).toEqual([]);
    // Limpieza del resto de filas de la prueba.
    await store.deleteAssignment({ userId: usuario, roleId: 'rol-servidor', guildId: 'g1' });
    await store.deleteUserGrant({ userId: usuario, permission: 'directo.no', guildId: 'g1' });
    await servicio.stop();
  });

  it('las escrituras son idempotentes (ids deterministas)', async () => {
    const cliente = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const servicio = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => cliente });
    await servicio.start();
    const store = createPrismaPermissionStore({ database: servicio, logger });
    const usuario = `idempotente-${Date.now()}`;

    await store.saveAssignment({ userId: usuario, roleId: 'rol-x' });
    await store.saveAssignment({ userId: usuario, roleId: 'rol-x' });
    const grants = await store.listUserGrants({ userId: usuario, guildId: null });
    expect(grants.filter((grant) => grant.permission === 'role:rol-x')).toHaveLength(1);
    await store.deleteAssignment({ userId: usuario, roleId: 'rol-x' });
    await servicio.stop();
  });

  it('los repositorios participan en transacciones existentes (rollback)', async () => {
    const cliente = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const servicio = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => cliente });
    await servicio.start();
    const store = createPrismaPermissionStore({ database: servicio, logger });
    const usuario = `tx-store-${Date.now()}`;

    await expect(
      servicio.transaction(async () => {
        await store.saveAssignment({ userId: usuario, roleId: 'rol-en-tx' });
        throw new Error('rollback deliberado');
      }),
    ).rejects.toThrow('rollback deliberado');
    const grants = await store.listUserGrants({ userId: usuario, guildId: null });
    expect(grants).toEqual([]);
    await servicio.stop();
  });

  it('aislamiento entre bots: datos que no se mezclan', async () => {
    const clienteA = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const clienteB = new PrismaSecundario({ datasources: { db: { url: URL_SECUNDARIO } } });
    const servicioA = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => clienteA });
    const servicioB = createDatabaseService({ url: URL_SECUNDARIO, logger, createClient: () => clienteB });
    await servicioA.start();
    await servicioB.start();
    const storeA = createPrismaPermissionStore({ database: servicioA, logger });
    const storeB = createPrismaPermissionStore({ database: servicioB, logger });
    const rol = `aislamiento-${Date.now()}`;

    await storeA.saveRole(defineRole({ id: rol, permissions: ['x.y'] }));
    const rolesB = await storeB.listRoles();
    expect(rolesB.some((r) => r.id === rol)).toBe(false);
    await storeA.deleteRole(rol);
    await servicioA.stop();
    await servicioB.stop();
  });
});

if (!postgresDisponible) {
  console.warn('[pruebas] PostgreSQL no disponible: las pruebas en vivo del almacén de permisos quedan PENDIENTES.');
}
