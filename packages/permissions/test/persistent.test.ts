import { describe, expect, it, vi } from 'vitest';
import { createPersistentPermissionProvider, type GrantsCache } from '@framework/permissions';
import { createMemoryPermissionStoreAdapter } from './helpers/memory-store';
import { isTcpHostOpen } from '../../../test/helpers/service-probe';
import { createDatabaseService, createPrismaPermissionStore } from '@framework/database';
import { createPermissionManager, defineRole } from '@framework/permissions';
import { createLogger, type Logger } from '@framework/logger';
import { PrismaClient } from '../../../test/fixtures/permisos/generated/prisma';
import { provisionarBases, URL_PRUEBAS_A } from '../../../test/fixtures/permisos/provision';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

/** Caché en memoria que cuenta operaciones: para verificar invalidaciones. */
function cacheEspia(): GrantsCache & { lecturas: () => number; claves: () => string[] } {
  const valores = new Map<string, string>();
  let lecturas = 0;
  return {
    getJson: async <T,>(key: string): Promise<T | null> => {
      lecturas += 1;
      const bruto = valores.get(key);
      return bruto !== undefined ? (JSON.parse(bruto) as T) : null;
    },
    setJson: vi.fn(async (key: string, value: unknown) => {
      valores.set(key, JSON.stringify(value));
    }),
    getString: vi.fn(async (key: string) => valores.get(key) ?? null),
    setString: vi.fn(async (key: string, value: string) => {
      valores.set(key, value);
    }),
    del: vi.fn(async (key: string) => valores.delete(key)),
    lecturas: () => lecturas,
    claves: () => [...valores.keys()],
  };
}

/** Adaptador PermissionStore en memoria (para las partes sin PostgreSQL). */
function crearMemoria() {
  return createMemoryPermissionStoreAdapter();
}

describe('PersistentPermissionProvider (almacén en memoria)', () => {
  it('siembra, lista y asigna: getGrants compone rol y concesiones directas', async () => {
    const store = crearMemoria();
    const provider = createPersistentPermissionProvider({ store, logger });
    const rol = defineRole({ id: 'mod', permissions: ['mod.ban'] });

    await provider.seed([rol]);
    expect(await provider.listRoles()).toEqual([expect.objectContaining({ id: 'mod' })]);
    // Siembrar de nuevo no duplica.
    await provider.seed([rol]);
    expect((await provider.listRoles()).filter((r) => r.id === 'mod')).toHaveLength(1);

    await provider.assignRole({ userId: 'ana', roleId: 'mod' });
    await provider.grantUser({ userId: 'ana', permission: 'extra.usar', allowed: true });
    const grants = await provider.getGrants({ userId: 'ana', guildId: null });
    expect(grants).toEqual(
      expect.arrayContaining([
        { permission: 'role:mod', allowed: true },
        { permission: 'extra.usar', allowed: true },
      ]),
    );
  });

  it('revoca roles y concesiones individuales', async () => {
    const store = crearMemoria();
    const provider = createPersistentPermissionProvider({ store, logger });

    await provider.seed([defineRole({ id: 'mod', permissions: ['mod.ban'] })]);
    await provider.assignRole({ userId: 'ana', roleId: 'mod' });
    await provider.grantUser({ userId: 'ana', permission: 'extra.usar', allowed: false });

    await provider.revokeRole({ userId: 'ana', roleId: 'mod' });
    await provider.revokeUserGrant({ userId: 'ana', permission: 'extra.usar' } as { userId: string; permission: string });
    expect(await provider.getGrants({ userId: 'ana', guildId: null })).toEqual([]);
  });

  it('la caché evita consultas repetidas al almacén y se invalida al asignar', async () => {
    const store = crearMemoria();
    const espia = vi.spyOn(store, 'listUserGrants');
    const cache = cacheEspia();
    const provider = createPersistentPermissionProvider({ store, logger, cache, ttlSeconds: 60 });

    await provider.seed([defineRole({ id: 'mod', permissions: ['mod.ban'] })]);
    await provider.getGrants({ userId: 'ana', guildId: null });
    await provider.getGrants({ userId: 'ana', guildId: null });
    expect(espia).toHaveBeenCalledTimes(1); // la segunda fue servida desde caché

    await provider.assignRole({ userId: 'ana', roleId: 'mod' });
    const grants = await provider.getGrants({ userId: 'ana', guildId: null });
    expect(grants).toContainEqual({ permission: 'role:mod', allowed: true });
    expect(espia).toHaveBeenCalledTimes(2); // la asignación invalidó la entrada
  });

  it('un cambio de rol invalida la versión de la caché', async () => {
    const store = crearMemoria();
    const cache = cacheEspia();
    const provider = createPersistentPermissionProvider({ store, logger, cache, ttlSeconds: 60 });

    await provider.seed([defineRole({ id: 'v1', permissions: ['x.y'] })]);
    await provider.getGrants({ userId: 'ana', guildId: null });
    const clavesAntes = cache.claves().filter((clave) => clave.includes('grants'));

    await provider.saveRole(defineRole({ id: 'v1', permissions: ['x.z'] })); // bump de versión
    await provider.getGrants({ userId: 'ana', guildId: null });
    const clavesDespues = cache.claves().filter((clave) => clave.includes('grants'));
    // La clave antigua queda huérfana (la nueva versión usa otra clave).
    expect(clavesDespues.some((clave) => !clavesAntes.includes(clave))).toBe(true);
  });

  it('consultas simultáneas del mismo usuario colapsan en una sola consulta (single-flight)', async () => {
    const store = crearMemoria();
    let consultas = 0;
    const lento = {
      ...store,
      listUserGrants: async (): Promise<never[]> => {
        consultas += 1;
        await new Promise((resolver) => setTimeout(resolver, 30));
        return [];
      },
    };
    const provider = createPersistentPermissionProvider({ store: lento, logger });
    await Promise.all([
      provider.getGrants({ userId: 'ana', guildId: null }),
      provider.getGrants({ userId: 'ana', guildId: null }),
      provider.getGrants({ userId: 'ana', guildId: null }),
    ]);
    expect(consultas).toBe(1);
  });

  it('persiste los datos entre instancias del proveedor (mismo almacén)', async () => {
    const store = crearMemoria();
    const primera = createPersistentPermissionProvider({ store, logger });
    await primera.seed([defineRole({ id: 'mod', permissions: ['mod.ban'] })]);
    await primera.assignRole({ userId: 'ana', roleId: 'mod' });

    // "Reinicio": un proveedor nuevo sobre el mismo almacén persistente.
    const segunda = createPersistentPermissionProvider({ store, logger });
    const grants = await segunda.getGrants({ userId: 'ana', guildId: null });
    expect(grants).toContainEqual({ permission: 'role:mod', allowed: true });
  });
});

const postgresDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const basesListas = postgresDisponible ? await provisionarBases(['bot_pruebas_a']) : false;
if (postgresDisponible && !basesListas) {
  console.warn('[pruebas] la base del proveedor persistente no pudo provisionarse: la suite queda PENDIENTE.');
}
const URL_PRINCIPAL = URL_PRUEBAS_A;

describe.skipIf(!postgresDisponible || !basesListas)('proveedor persistente con PostgreSQL real', () => {
  it('compatible con el evaluador: concede por rol y deniega por denegación directa', async () => {
    const cliente = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const servicio = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => cliente });
    await servicio.start();
    const store = createPrismaPermissionStore({ database: servicio, logger });
    const usuario = `eval-${Date.now()}`;

    await store.saveRole(defineRole({ id: `${usuario}-mod`, permissions: ['prueba.rol'] }));
    await store.saveAssignment({ userId: usuario, roleId: `${usuario}-mod` });
    await store.saveUserGrant({ userId: usuario, permission: 'prueba.directa', allowed: false });
    // El rol concede el permiso de rol; la denegación directa bloquea el directo.
    await store.saveUserGrant({ userId: usuario, permission: 'prueba.directa.si', allowed: true });

    const provider = createPersistentPermissionProvider({ store, logger });
    const manager = createPermissionManager({ provider, roleSource: provider, logger, botId: 'prueba' });
    await manager.initialize();
    expect((await manager.check(usuario, null, 'prueba.rol')).allowed).toBe(true);
    const denegada = await manager.check(usuario, null, 'prueba.directa');
    expect(denegada.allowed).toBe(false);
    expect(denegada.trace.join(' ')).toContain('denegación directa');

    // Limpieza.
    await store.deleteRole(`${usuario}-mod`);
    await store.deleteAssignment({ userId: usuario, roleId: `${usuario}-mod` });
    await store.deleteUserGrant({ userId: usuario, permission: 'prueba.directa' });
    await store.deleteUserGrant({ userId: usuario, permission: 'prueba.directa.si' });
    await servicio.stop();
  });

  it('los datos sobreviven a una nueva instancia del proveedor', async () => {
    const cliente = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const servicio = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => cliente });
    await servicio.start();
    const store = createPrismaPermissionStore({ database: servicio, logger });
    const usuario = `rein-${Date.now()}`;
    const rol = `${usuario}-rol`;

    await store.saveRole(defineRole({ id: rol, permissions: ['prueba.persistente'] }));
    await store.saveAssignment({ userId: usuario, roleId: rol });
    await servicio.stop();

    // Nueva conexión y nuevo proveedor: los datos siguen ahí.
    const cliente2 = new PrismaClient({ datasources: { db: { url: URL_PRINCIPAL } } });
    const servicio2 = createDatabaseService({ url: URL_PRINCIPAL, logger, createClient: () => cliente2 });
    await servicio2.start();
    const store2 = createPrismaPermissionStore({ database: servicio2, logger });
    const grants = await createPersistentPermissionProvider({ store: store2, logger }).getGrants({
      userId: usuario,
      guildId: null,
    });
    expect(grants).toContainEqual({ permission: `role:${rol}`, allowed: true });

    // Limpieza.
    const storeLimpieza = createPrismaPermissionStore({ database: servicio2, logger });
    await storeLimpieza.deleteRole(rol);
    await storeLimpieza.deleteAssignment({ userId: usuario, roleId: rol });
    await servicio2.stop();
  });
});

if (!postgresDisponible) {
  console.warn('[pruebas] PostgreSQL no disponible: las pruebas en vivo del proveedor persistente quedan PENDIENTES.');
}
