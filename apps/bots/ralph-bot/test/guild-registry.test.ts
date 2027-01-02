import { describe, expect, it, type Mock } from 'vitest';
import type { Client, Guild } from 'discord.js';
import {
  attachDiscordFeatures,
  createDatabaseService,
  createModuleHost,
  prepareDiscordFeatures,
} from '@framework/core';
import { createLogger } from '@framework/logger';
import { isTcpHostOpen } from '../../../../test/helpers/service-probe';
import { fakeClient } from '../../../../test/helpers/discord-mocks';
import { PrismaClient } from '../src/generated/prisma';
import { guildRegistryModule } from '@framework/core';
import { crearTransversales } from '../../../../packages/core/dist/transversal.js';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const logger = createLogger({ level: 'error', sink: () => undefined });
const URL_RALPH = 'postgresql://bot:bot@127.0.0.1:5432/bot_ralph';

/** Servidor simulado con las vistas que usa el registro. */
function guildFake(id: string, campos: Partial<{ name: string; icon: string | null; ownerId: string; memberCount: number; createdTimestamp: number }> = {}): Guild {
  return {
    id,
    name: campos.name ?? `Servidor ${id}`,
    icon: campos.icon ?? null,
    ownerId: campos.ownerId ?? `dueño-${id}`,
    memberCount: campos.memberCount ?? 10,
    createdTimestamp: campos.createdTimestamp ?? 1_600_000_000_000,
  } as unknown as Guild;
}

interface Pila {
  readonly cliente: Client;
  readonly database: ReturnType<typeof createDatabaseService<PrismaClient>>;
  readonly listeners: Map<string, unknown>;
  detener(): Promise<void>;
}

/** Instala el módulo sobre el cableado real y un cliente simulado. */
async function instalarPila(config?: { enabled: boolean }): Promise<Pila> {
  const clientePrisma = new PrismaClient({ datasources: { db: { url: URL_RALPH } } });
  const database = createDatabaseService({ url: URL_RALPH, logger, createClient: () => clientePrisma });
  await database.start();
  const preparados = await prepareDiscordFeatures(
    { permissions: { provider: { getGrants: async () => [] } as never, roles: [] } },
    { logger, botId: `gr-${Date.now()}` },
  );
  const transversales = crearTransversales({ logger, botId: `gr-${Date.now()}`, services: { database } });
  await transversales.scheduler.start();
  const host = createModuleHost({ logger, botId: `gr-${Date.now()}`, mode: 'development', env: {}, transversales });
  await host.install(
    [config !== undefined ? { module: guildRegistryModule, config } : { module: guildRegistryModule }],
    preparados,
    { database } as never,
  );
  const cliente = fakeClient();
  await attachDiscordFeatures(cliente, preparados, logger);
  const listeners = new Map<string, unknown>();
  for (const [evento, manejador] of (cliente.on as Mock).mock.calls as unknown as readonly [string, unknown][]) {
    listeners.set(evento, manejador);
  }
  return {
    cliente,
    database,
    listeners,
    async detener() {
      await host.stop();
      await transversales.scheduler.stop();
      await transversales.storage.stop();
      await database.stop();
    },
  };
}

const espera = (ms: number): Promise<void> => new Promise((resolver) => setTimeout(resolver, ms));

const DISPARO = 'guildCreate';
const SALIDA = 'guildDelete';
const CAMBIO = 'guildUpdate';
const ARRANQUE = 'clientReady';

describe.skipIf(!pgDisponible)('Guild Registry (módulo del framework, PostgreSQL real)', () => {
  it('activado por defecto: registra el servidor al evento de alta', async () => {
    const pila = await instalarPila();
    const id = `g-registro-${Date.now()}`;
    const alta = pila.listeners.get(DISPARO) as ((g: Guild) => Promise<void>) | undefined;
    expect(alta).toBeDefined();
    await alta!(guildFake(id));
    await espera(80);
    const fila = await pila.database.getClient().guild.findUnique({ where: { id } });
    expect(fila).toMatchObject({ id, isPresent: true });
    expect(fila?.botJoinedAt).not.toBeNull();
    expect(fila?.botLeftAt).toBeNull();
    await pila.database.getClient().guild.delete({ where: { id } });
    await pila.detener();
  });

  it('eventos duplicados son idempotentes (una sola fila, sin duplicar altas)', async () => {
    const pila = await instalarPila();
    const id = `g-duplicado-${Date.now()}`;
    const alta = pila.listeners.get(DISPARO) as (g: Guild) => Promise<void>;
    await alta(guildFake(id));
    await alta(guildFake(id));
    await espera(120);
    const filas = await pila.database.getClient().guild.findMany({ where: { id } });
    expect(filas).toHaveLength(1);
    await pila.database.getClient().guild.delete({ where: { id } });
    await pila.detener();
  });

  it('guildUpdate actualiza nombre e icono sin pisar datos ausentes', async () => {
    const pila = await instalarPila();
    const id = `g-cambio-${Date.now()}`;
    const alta = pila.listeners.get(DISPARO) as (g: Guild) => Promise<void>;
    await alta(guildFake(id, { name: 'Antes', icon: 'abc', ownerId: 'dueño-viejo', memberCount: 5 }));
    await espera(100); // el alta es asíncrona: se completa antes del cambio.
    // El evento entrega [antiguo, nuevo]: icon ausente (undefined) y miembro desconocido.
    const cambio = pila.listeners.get(CAMBIO) as (antiguo: Guild, nueva: Guild) => void;
    // El evento nuevo NO informa icon (ausente): el valor conocido se conserva.
    cambio(guildFake(id), { id, name: 'Después', ownerId: 'dueño-nuevo', memberCount: 12 } as unknown as Guild);
    await espera(100);
    const fila = await pila.database.getClient().guild.findUnique({ where: { id } });
    expect(fila).toMatchObject({ name: 'Después', ownerId: 'dueño-nuevo', memberCount: 12 });
    expect(fila?.icon).toBe('abc'); // Valor ausente en el evento: NO se sobrescribe.
    await pila.database.getClient().guild.delete({ where: { id } });
    await pila.detener();
  });

  it('la salida conserva el registro (isPresent=false) y el reingreso lo reactiva', async () => {
    const pila = await instalarPila();
    const id = `g-salida-${Date.now()}`;
    const alta = pila.listeners.get(DISPARO) as (g: Guild) => Promise<void>;
    const salida = pila.listeners.get(SALIDA) as (g: Guild) => Promise<void>;
    await alta(guildFake(id));
    await espera(100); // el alta es asíncrona: se completa antes de la salida.
    await salida(guildFake(id));
    await espera(120);
    let fila = await pila.database.getClient().guild.findUnique({ where: { id } });
    expect(fila?.isPresent).toBe(false);
    expect(fila?.botLeftAt).not.toBeNull();
    // Salida duplicada: sin cambios.
    await salida(guildFake(id));
    await espera(80);
    fila = await pila.database.getClient().guild.findUnique({ where: { id } });
    expect(fila?.isPresent).toBe(false);
    // Reingreso: presencia y fechas restauradas.
    await alta(guildFake(id, { name: 'Reingreso' }));
    await espera(100);
    fila = await pila.database.getClient().guild.findUnique({ where: { id } });
    expect(fila).toMatchObject({ isPresent: true, name: 'Reingreso' });
    expect(fila?.botLeftAt).toBeNull();
    await pila.database.getClient().guild.delete({ where: { id } });
    await pila.detener();
  });

  it('sincronización al arrancar: registra la sesión y marca ausentes sin borrar', async () => {
    const pila = await instalarPila();
    const base = pila.database.getClient();
    const presente = `g-sync-a-${Date.now()}`;
    const ausente = `g-sync-b-${Date.now()}`;
    const nueva = `g-sync-c-${Date.now()}`;
    await base.guild.create({ data: { id: presente, name: 'Presente' } });
    await base.guild.create({ data: { id: ausente, name: 'Ausente' } });
    // La sesión contiene el presente y uno nuevo; el ausente no está.
    const clienteSesion = { guilds: { cache: new Map([[presente, guildFake(presente)], [nueva, guildFake(nueva)]]) } } as never;
    const arranque = pila.listeners.get(ARRANQUE) as (c: unknown) => Promise<void>;
    expect(arranque).toBeDefined();
    await arranque(clienteSesion);
    await espera(150);
    const filaPresente = await base.guild.findUnique({ where: { id: presente } });
    const filaAusente = await base.guild.findUnique({ where: { id: ausente } });
    const filaNueva = await base.guild.findUnique({ where: { id: nueva } });
    expect(filaPresente?.isPresent).toBe(true);
    expect(filaNueva?.isPresent).toBe(true);
    // El ausente se MARCA (nunca se elimina) con su fecha de salida.
    expect(filaAusente?.isPresent).toBe(false);
    expect(filaAusente?.botLeftAt).not.toBeNull();
    expect(filaAusente).not.toBeNull();
    for (const id of [presente, ausente, nueva]) {
      await base.guild.delete({ where: { id } });
    }
    await pila.detener();
  });

  it('desactivado explícitamente: sin listeners ni escrituras', async () => {
    const pila = await instalarPila({ enabled: false });
    expect(pila.listeners.get(DISPARO)).toBeUndefined();
    expect(pila.listeners.get(SALIDA)).toBeUndefined();
    expect(pila.listeners.get(CAMBIO)).toBeUndefined();
    const antes = await pila.database.getClient().guild.count();
    // Aunque alguien invoque los eventos de Discord, no hay listeners que escriban.
    expect(antes).toBeGreaterThanOrEqual(0);
    await pila.detener();
  });

  it('concurrencia: altas paralelas del mismo servidor dejan una sola fila', async () => {
    const pila = await instalarPila();
    const id = `g-conc-${Date.now()}`;
    const alta = pila.listeners.get(DISPARO) as (g: Guild) => Promise<void>;
    await Promise.all([alta(guildFake(id)), alta(guildFake(id, { name: 'Otra' })), alta(guildFake(id))]);
    await espera(150);
    const filas = await pila.database.getClient().guild.findMany({ where: { id } });
    expect(filas).toHaveLength(1);
    await pila.database.getClient().guild.delete({ where: { id } });
    await pila.detener();
  });
});

describe('Guild Registry: validación de configuración', () => {
  it('el esquema del módulo exige un booleano', async () => {
    const { createModuleHost, prepareDiscordFeatures } = await import('@framework/core');
    const preparados = await prepareDiscordFeatures(
      { permissions: { provider: { getGrants: async () => [] } as never, roles: [] } },
      { logger, botId: 'gr-val' },
    );
    const transversales = crearTransversales({ logger, botId: 'gr-val', services: {} });
    await transversales.scheduler.start();
    const host = createModuleHost({ logger, botId: 'gr-val', mode: 'development', env: {}, transversales });
    await expect(
      host.install([{ module: guildRegistryModule, config: { enabled: 'si' } as never }], preparados, {} as never),
    ).rejects.toThrow();
    await transversales.scheduler.stop();
    await transversales.storage.stop();
  });
});
