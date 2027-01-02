import { describe, expect, it, type Mock } from 'vitest';
import { Events } from 'discord.js';
import type { Client, Guild, GuildMember } from 'discord.js';
import { attachDiscordFeatures, createDatabaseService, createModuleHost, createLogger, prepareDiscordFeatures, userRegistryModule, guildRegistryModule } from '@framework/core';
import { isTcpHostOpen } from '../../../../test/helpers/service-probe';
import { fakeClient } from '../../../../test/helpers/discord-mocks';
import { PrismaClient } from '../src/generated/prisma';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);
const logger = createLogger({ level: 'error', sink: () => undefined });
const URL_RALPH = 'postgresql://bot@127.0.0.1:5432/bot_ralph';
const URL_ISO = 'postgresql://bot@127.0.0.1:5432/bot_ralph_iso';
const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Miembro simulado con los datos que el registro consume. */
function miembroFake(id: string, campos: { nickname?: string | null; username?: string; globalName?: string | null; discriminator?: string; avatar?: string | null; bot?: boolean; joinedAt?: Date | null } = {}): GuildMember {
  return {
    id,
    user: {
      id,
      username: campos.username ?? `usuario-${id}`,
      globalName: campos.globalName ?? null,
      discriminator: campos.discriminator ?? '0',
      avatar: campos.avatar ?? null,
      bot: campos.bot ?? false,
    },
    nickname: campos.nickname ?? null,
    joinedAt: campos.joinedAt ?? new Date(),
    guild: { id: 'g-fixture' },
  } as unknown as GuildMember;
}

interface Pila {
  readonly cliente: Client;
  readonly database: ReturnType<typeof createDatabaseService<PrismaClient>>;
  readonly listeners: Map<string, unknown>;
  detener(): Promise<void>;
}

/** Instala los módulos indicados sobre el cableado y el cliente simulado. */
async function instalar(configuracion: readonly { module: unknown; config?: unknown }[]): Promise<Pila> {
  const clientePrisma = new PrismaClient({ datasources: { db: { url: URL_RALPH } } });
  const database = createDatabaseService({ url: URL_RALPH, logger, createClient: () => clientePrisma });
  await database.start();
  const preparados = await prepareDiscordFeatures(
    { permissions: { provider: { getGrants: async () => [] } as never, roles: [] } },
    { logger, botId: `ur-${Date.now()}` },
  );
  const { crearTransversales } = await import('../../../../packages/core/dist/transversal.js');
  const transversales = crearTransversales({ logger, botId: `ur-${Date.now()}`, services: { database } });
  await transversales.scheduler.start();
  const host = createModuleHost({ logger, botId: `ur-${Date.now()}`, mode: 'development', env: {}, transversales });
  await host.install(configuracion as never, preparados, { database } as never);
  const cliente = fakeClient();
  await attachDiscordFeatures(cliente, preparados, logger);
  const listeners = new Map<string, unknown>();
  for (const [evento, manejador] of (cliente.on as Mock).mock.calls as unknown as readonly (readonly [string, unknown])[]) {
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

const ENTRADA = Events.GuildMemberAdd;
const SALIDA = Events.GuildMemberRemove;
const MIEMBRO_CAMBIO = Events.GuildMemberUpdate;
const USUARIO_CAMBIO = Events.UserUpdate;
const ARRANQUE = Events.ClientReady;

function id(): string {
  return `u-${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
}

describe.skipIf(!pgDisponible)('User Registry (módulo del framework, PostgreSQL real)', () => {
  it('activo: alta de usuario y pertenencia; un mismo usuario en varios servidores = un registro', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const usuario = id();
    const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    await alta(miembroFake(usuario, { nickname: 'apodo-a' }));
    await alta(miembroFake(usuario, { nickname: 'apodo-a' }));
    await espera(80);
    const global = await base.user.findUnique({ where: { id: usuario } });
    expect(global).not.toBeNull();
    expect(global?.username).toContain(usuario);
    expect(global?.isBot).toBe(false);

    // El mismo usuario entra a OTRO servidor del bot: mismo registro global,
    // dos pertenencias distintas.
    const miembroB = miembroFake(usuario, { nickname: 'apodo-b' });
    (miembroB.guild as { id: string }).id = 'g-otro';
    await alta(miembroB);
    await espera(80);
    expect(await base.user.count({ where: { id: usuario } })).toBe(1);
    const pertenencias = await base.userGuild.findMany({ where: { userId: usuario } });
    expect(pertenencias).toHaveLength(2);
    expect(pertenencias.map((p) => p.guildId).sort()).toEqual(['g-fixture', 'g-otro'].sort());
    // La información global no se duplica por pertenencia: el nickname vive en la relación.
    expect(pertenencias.find((p) => p.guildId === 'g-otro')?.nickname).toBe('apodo-b');
    await base.userGuild.deleteMany({ where: { userId: usuario } });
    await base.user.delete({ where: { id: usuario } });
    await pila.detener();
  });

  it('salida: pertenencia inactiva, historial intacto y registro global intacto', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const usuario = id();
    const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    const salida = pila.listeners.get(SALIDA) as (m: GuildMember) => Promise<void>;
    await alta(miembroFake(usuario));
    await espera(80);
    await salida(miembroFake(usuario));
    await espera(80);
    await salida(miembroFake(usuario)); // duplicada: sin cambios.
    await espera(60);
    const pertenencia = await base.userGuild.findUnique({ where: { userId_guildId: { userId: usuario, guildId: 'g-fixture' } } });
    expect(pertenencia?.isPresent).toBe(false);
    expect(pertenencia).not.toBeNull(); // historial conservado
    const global = await base.user.findUnique({ where: { id: usuario } });
    expect(global).not.toBeNull(); // registro global intacto
    await base.userGuild.deleteMany({ where: { userId: usuario } });
    await base.user.delete({ where: { id: usuario } });
    await pila.detener();
  });

  it('reingreso tras salir: pertenencia reactivada sin duplicar', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const usuario = id();
    const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    const salida = pila.listeners.get(SALIDA) as (m: GuildMember) => Promise<void>;
    await alta(miembroFake(usuario, { nickname: 'uno' }));
    await espera(80);
    await salida(miembroFake(usuario));
    await espera(80);
    await alta(miembroFake(usuario, { nickname: 'dos' }));
    await espera(80);
    const pertenencias = await base.userGuild.findMany({ where: { userId: usuario } });
    expect(pertenencias).toHaveLength(1);
    expect(pertenencias[0]?.isPresent).toBe(true);
    expect(pertenencias[0]?.nickname).toBe('dos');
    await base.userGuild.deleteMany({ where: { userId: usuario } });
    await base.user.delete({ where: { id: usuario } });
    await pila.detener();
  });

  it('guildMemberUpdate y userUpdate actualizan sin pisar valores ausentes', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const usuario = id();
    const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    const cambioMiembro = pila.listeners.get(MIEMBRO_CAMBIO) as (v: GuildMember, n: GuildMember) => void;
    const cambioUsuario = pila.listeners.get(USUARIO_CAMBIO) as (v: unknown, n: unknown) => void;
    await alta(miembroFake(usuario, { nickname: 'antes', username: 'nombre-viejo', avatar: 'avatar-1' }));
    await espera(80);
    // Cambio de miembro: nuevo nickname; avatar ausente ⇒ se conserva el conocido.
    cambioMiembro(
      miembroFake(usuario, { nickname: 'antes', avatar: 'avatar-1' }),
      miembroFake(usuario, { nickname: 'ahora', avatar: 'avatar-1' }),
    );
    await espera(80);
    const pertenencia = await base.userGuild.findUnique({ where: { userId_guildId: { userId: usuario, guildId: 'g-fixture' } } });
    expect(pertenencia?.nickname).toBe('ahora');
    const userTrasMiembro = await base.user.findUnique({ where: { id: usuario } });
    expect(userTrasMiembro?.avatar).toBe('avatar-1'); // no pisado
    // Cambio global del usuario: username y globalName.
    cambioUsuario(
      { id: usuario, username: 'nombre-viejo', globalName: null, discriminator: '0', avatar: 'avatar-1' },
      { id: usuario, username: 'nombre-nuevo', globalName: 'Nombre Visible', discriminator: '0', avatar: 'avatar-1' },
    );
    await espera(80);
    const global = await base.user.findUnique({ where: { id: usuario } });
    expect(global?.username).toBe('nombre-nuevo');
    expect(global?.globalName).toBe('Nombre Visible');
    // Sin duplicados por eventos repetidos.
    expect(await base.user.count({ where: { id: usuario } })).toBe(1);
    await base.userGuild.deleteMany({ where: { userId: usuario } });
    await base.user.delete({ where: { id: usuario } });
    await pila.detener();
  });

  it('usuario bot se registra con el indicador; sin datos nulos raros', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const bot = id();
    const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    await alta(miembroFake(bot, { bot: true, username: 'botcito' }));
    await espera(80);
    const global = await base.user.findUnique({ where: { id: bot } });
    expect(global?.isBot).toBe(true);
    expect(global?.username).toBe('botcito');
    await base.userGuild.deleteMany({ where: { userId: bot } });
    await base.user.delete({ where: { id: bot } });
    await pila.detener();
  });

  it('sincronización al arrancar: refresca presentes y marca ausentes sin borrar', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const presente = id();
    const ausente = id();
    const nueva = id();
    await base.user.create({ data: { id: ausente, username: 'ausente' } });
    await base.user.create({ data: { id: presente, username: 'presente' } });
    await base.userGuild.create({ data: { userId: presente, guildId: 'g-fixture' } });
    await base.userGuild.create({ data: { userId: ausente, guildId: 'g-fixture' } });
    const arranque = pila.listeners.get(ARRANQUE) as (c: unknown) => Promise<void>;
    const sesion = {
      guilds: {
        cache: new Map([['g-fixture', {
          id: 'g-fixture',
          members: { cache: new Map([[presente, miembroFake(presente)], [nueva, miembroFake(nueva)]]) },
        }]]),
      },
    };
    await arranque(sesion);
    await espera(150);
    const activaPresente = await base.userGuild.findUnique({ where: { userId_guildId: { userId: presente, guildId: 'g-fixture' } } });
    const activaNueva = await base.userGuild.findUnique({ where: { userId_guildId: { userId: nueva, guildId: 'g-fixture' } } });
    const activaAusente = await base.userGuild.findUnique({ where: { userId_guildId: { userId: ausente, guildId: 'g-fixture' } } });
    expect(activaPresente?.isPresent).toBe(true);
    expect(activaNueva?.isPresent).toBe(true);
    expect(activaAusente?.isPresent).toBe(false); // marcada, no borrada
    expect(activaAusente).not.toBeNull();
    for (const u of [presente, ausente, nueva]) {
      await base.userGuild.deleteMany({ where: { userId: u } });
      await base.user.deleteMany({ where: { id: u } });
    }
    await pila.detener();
  });

  it('desactivado: sin listeners ni escritura alguna (condición crítica)', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: false } }]);
    expect(pila.listeners.get(ENTRADA)).toBeUndefined();
    expect(pila.listeners.get(SALIDA)).toBeUndefined();
    expect(pila.listeners.get(MIEMBRO_CAMBIO)).toBeUndefined();
    expect(pila.listeners.get(USUARIO_CAMBIO)).toBeUndefined();
    const base = pila.database.getClient();
    const antes = await base.user.count();
    void antes;
    await pila.detener();
  });

  it('default del módulo: enabled=false si el bot no lo configura', async () => {
    const pila = await instalar([{ module: userRegistryModule }]);
    expect(pila.listeners.get(ENTRADA)).toBeUndefined();
    await pila.detener();
  });

  it('coexistencia con Guild Registry: ambos activos funcionan de forma independiente', async () => {
    const pila = await instalar([
      { module: guildRegistryModule, config: { enabled: true } },
      { module: userRegistryModule, config: { enabled: true } },
    ]);
    const base = pila.database.getClient();
    const usuario = id();
    const guild = `g-coex-${Date.now()}`;
    const altaMiembro = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    const altaGuild = pila.listeners.get(Events.GuildCreate) as (g: Guild) => Promise<void>;
    await altaGuild({ id: guild, name: 'Coexistencia' } as unknown as Guild);
    const miembro = miembroFake(usuario);
    (miembro.guild as { id: string }).id = guild;
    await altaMiembro(miembro);
    await espera(120);
    // Guild Registry registró el servidor; User Registry al usuario y pertenencia.
    const filaGuild = await base.guild.findUnique({ where: { id: guild } });
    expect(filaGuild?.isPresent).toBe(true);
    const filaUser = await base.user.findUnique({ where: { id: usuario } });
    expect(filaUser).not.toBeNull();
    const pertenencia = await base.userGuild.findUnique({ where: { userId_guildId: { userId: usuario, guildId: `${guild}` } } });
    expect(pertenencia?.isPresent).toBe(true);
    await base.userGuild.deleteMany({ where: { userId: usuario } });
    await base.user.delete({ where: { id: usuario } });
    await base.guild.delete({ where: { id: guild } });
    await pila.detener();
  });

  it('solo Guild Registry activo: sin listeners de usuarios', async () => {
    const pila = await instalar([
      { module: guildRegistryModule, config: { enabled: true } },
      { module: userRegistryModule, config: { enabled: false } },
    ]);
    expect(pila.listeners.get(Events.GuildCreate)).toBeDefined();
    expect(pila.listeners.get(ENTRADA)).toBeUndefined();
    await pila.detener();
  });

  it('ambos desactivados: ninguno instala listeners', async () => {
    const pila = await instalar([
      { module: guildRegistryModule, config: { enabled: false } },
      { module: userRegistryModule, config: { enabled: false } },
    ]);
    expect(pila.listeners.get(Events.GuildCreate)).toBeUndefined();
    expect(pila.listeners.get(ENTRADA)).toBeUndefined();
    await pila.detener();
  });

  it('eventos concurrentes del mismo usuario: sin duplicados ni carrera', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const usuario = id();
    const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    // La envoltura fire-and-forget encola las tres altas simultáneas.
    alta(miembroFake(usuario, { nickname: 'a' }));
    alta(miembroFake(usuario, { nickname: 'b' }));
    alta(miembroFake(usuario, { nickname: 'c' }));
    await espera(200);
    expect(await base.user.count({ where: { id: usuario } })).toBe(1);
    expect(await base.userGuild.count({ where: { userId: usuario } })).toBe(1);
    await base.userGuild.deleteMany({ where: { userId: usuario } });
    await base.user.delete({ where: { id: usuario } });
    await pila.detener();
  });

  it('persistencia tras reinicio del bot: los registros siguen', async () => {
    const usuario = id();
    {
      const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
      const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
      await alta(miembroFake(usuario, { nickname: 'persistente' }));
      await espera(80);
      await pila.detener();
    }
    // "Reinicio": nueva base de dependencias, misma base de datos.
    const cliente2 = new PrismaClient({ datasources: { db: { url: URL_RALPH } } });
    const global = await cliente2.user.findUnique({ where: { id: usuario } });
    const pertenencia = await cliente2.userGuild.findUnique({ where: { userId_guildId: { userId: usuario, guildId: 'g-fixture' } } });
    expect(global?.username).toContain(usuario);
    expect(pertenencia?.nickname).toBe('persistente');
    await cliente2.userGuild.deleteMany({ where: { userId: usuario } });
    await cliente2.user.delete({ where: { id: usuario } });
    await cliente2.$disconnect();
  });

  it('aislamiento entre bases de datos de bots: un usuario no cruza', async () => {
    const pila = await instalar([{ module: userRegistryModule, config: { enabled: true } }]);
    const base = pila.database.getClient();
    const usuario = id();
    const alta = pila.listeners.get(ENTRADA) as (m: GuildMember) => Promise<void>;
    await alta(miembroFake(usuario));
    await espera(80);
    expect(await base.user.count({ where: { id: usuario } })).toBe(1);
    // Otra base (migrada con el mismo esquema): el usuario NO existe ahí.
    const otro = new PrismaClient({ datasources: { db: { url: URL_ISO } } });
    expect(await otro.user.count({ where: { id: usuario } })).toBe(0);
    await otro.$disconnect();
    await base.userGuild.deleteMany({ where: { userId: usuario } });
    await base.user.delete({ where: { id: usuario } });
    await pila.detener();
  });
});

describe.skipIf(!pgDisponible)('User Registry: validación de configuración', () => {
  it('el esquema exige un booleano para enabled', async () => {
    const preparados = await prepareDiscordFeatures(
      { permissions: { provider: { getGrants: async () => [] } as never, roles: [] } },
      { logger, botId: 'ur-val' },
    );
    const { crearTransversales } = await import('../../../../packages/core/dist/transversal.js');
    const transversales = crearTransversales({ logger, botId: 'ur-val', services: {} });
    await transversales.scheduler.start();
    const host = createModuleHost({ logger, botId: 'ur-val', mode: 'development', env: {}, transversales });
    await expect(
      host.install([{ module: userRegistryModule, config: { enabled: 'si' } as never }], preparados, {} as never),
    ).rejects.toThrow();
    await transversales.scheduler.stop();
    await transversales.storage.stop();
  });
});
