import { describe, expect, it, vi, type Mock } from 'vitest';
import { Events } from 'discord.js';
import { attachDiscordFeatures, createLogger, prepareDiscordFeatures } from '@framework/core';
import { isTcpHostOpen } from '../../../../test/helpers/service-probe';
import { fakeChatInput, fakeClient } from '../../../../test/helpers/discord-mocks';
import { autorizadorDe, baseRalph, configurarServidor, guildDePrueba, limpiarServidor, servidorFake, interaccionAutoridad, clienteFake } from './helpers';
import { comandosRalph } from '../src/comandos/registro';
import { asistenteGuardar } from '../src/interacciones/asistente';
import { ROLES_RALPH } from '../src/config';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);

describe.skipIf(!pgDisponible)('autoridad nativa: propietario y administradores de Discord', () => {
  it('el propietario es Administrador de Ralph sin configuración previa (query directa)', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('propietario-nativo');
    // Sin fila de configuración: solo la autoridad nativa autoriza.
    const grants = await base.proveedor.grantsDe(guild, 'propietario', { guildOwnerId: 'propietario' });
    expect(base.proveedor.nivelDeGrants(grants)).toBe('admin');
    await base.database.stop();
  });

  it('un Administrador nativo de Discord también; ManageGuild o un permiso suelto no', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('admin-nativo');
    const admin = await base.proveedor.grantsDe(guild, 'ana', { discordPermissions: ['Administrator'] });
    expect(base.proveedor.nivelDeGrants(admin)).toBe('admin');
    const manageGuild = await base.proveedor.grantsDe(guild, 'ana', { discordPermissions: ['ManageGuild'] });
    expect(base.proveedor.nivelDeGrants(manageGuild)).toBe('ninguno');
    const suelto = await base.proveedor.grantsDe(guild, 'ana', { discordPermissions: ['BanMembers'] });
    expect(base.proveedor.nivelDeGrants(suelto)).toBe('ninguno');
    await base.database.stop();
  });

  it('el propietario a través del autorizador completo del framework', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('autorizador');
    const autorizador = autorizadorDe(base);
    // Con autoridad nativa incluida en la solicitud.
    const decision = await autorizador.authorize({
      userId: 'propietario',
      guildId: guild,
      guildOwnerId: 'propietario',
      requirements: { all: ['ralph.config'] },
    });
    expect(decision.allowed).toBe(true);
    // Un usuario cualquiera sin rol: denegado.
    const denegada = await autorizador.authorize({
      userId: 'dana',
      guildId: guild,
      guildOwnerId: 'propietario',
      requirements: { all: ['ralph.config'] },
    });
    expect(denegada.allowed).toBe(false);
    await base.database.stop();
  });

  it('el cambio de propietario se reconoce automáticamente (sin persistencia)', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('cambio-propietario');
    await configurarServidor(base.reposConfig, guild);
    const antes = await base.proveedor.grantsDe(guild, 'nuevo-dueno', { guildOwnerId: 'viejo-dueno' });
    expect(base.proveedor.nivelDeGrants(antes)).toBe('ninguno');
    const despues = await base.proveedor.grantsDe(guild, 'nuevo-dueno', { guildOwnerId: 'nuevo-dueno' });
    expect(base.proveedor.nivelDeGrants(despues)).toBe('admin');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('la autoridad nativa coexiste con los roles internos (sin degradarlos)', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('coexistencia');
    await configurarServidor(base.reposConfig, guild);
    base.rolesMiembro.set(`${guild}:beto`, ['rol-mod']);
    const moderador = await base.proveedor.grantsDe(guild, 'beto', { guildOwnerId: 'propietario' });
    expect(base.proveedor.nivelDeGrants(moderador)).toBe('moderador');
    // Sin datos de interacción (p. ej. contexto sin guild), el rol interno sigue.
    expect(await base.proveedor.nivelDe(guild, 'beto')).toBe('moderador');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('/setup por el pipeline real: propietario sí, miembro normal denegado', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('setup-propietario');
    const logger = createLogger({ level: 'error', sink: () => undefined });
    const preparados = await prepareDiscordFeatures(
      {
        commands: [comandosRalph.find((c) => c.name === 'setup')!],
        permissions: { provider: base.proveedor, roles: ROLES_RALPH as never },
      },
      { logger, botId: 'ralph-aut-nativo' },
    );
    const cliente = fakeClient({ application: { commands: { set: vi.fn(async (p: unknown[]) => p) } } });
    await attachDiscordFeatures(cliente, preparados, logger);
    const listener = (cliente.on as Mock).mock.calls.find(([evento]) => evento === Events.InteractionCreate)?.[1] as (i: unknown) => void;
    const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

    // Propietario (guild.ownerId = user.id): el asistente arranca.
    const interPropietario = fakeChatInput({
      commandName: 'setup',
      guildId: guild,
      guild: servidorFake(guild, { ownerId: 'propietario', cliente: clienteFake() }),
      user: { id: 'propietario' },
    });
    listener(interPropietario);
    await espera(60);
    expect(interPropietario.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true, embeds: [expect.anything()] }));

    // Miembro normal: denegación efímera del asistente.
    const interDana = fakeChatInput({
      commandName: 'setup',
      guildId: guild,
      guild: servidorFake(guild, { ownerId: 'propietario', cliente: clienteFake() }),
      user: { id: 'dana' },
    });
    listener(interDana);
    await espera(60);
    const respuestaDana = String((interDana.reply as Mock).mock.calls[0]?.[0]?.content ?? '');
    expect(respuestaDana).toContain('Solo un Administrador');

    // Administrador NATIVO de Discord (permiso Administrator, sin rol interno).
    const interAdminNativo = fakeChatInput({
      commandName: 'setup',
      guildId: guild,
      guild: servidorFake(guild, { ownerId: 'propietario', cliente: clienteFake() }),
      user: { id: 'dana-admin' },
      memberPermissions: { toArray: () => ['Administrator'] },
    });
    listener(interAdminNativo);
    await espera(60);
    expect(interAdminNativo.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true, embeds: [expect.anything()] }));
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('guardar el asistente exige ≥1 rol de Administrador: el aviso distingue la autoridad nativa', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('guardar-sin-roles');
    await base.reposConfig.aplicar(guild, { adminRoles: [] });
    const invocacion = await invocarHandler(asistenteGuardar, {
      guildId: guild,
      user: { id: 'propietario' },
      guild: servidorFake(guild, { ownerId: 'propietario' }),
    });
    expect(invocacion.efimeras[0]).toContain('Sin roles de Administrador');
    // El aviso ahora explica la alternativa nativa.
    expect(invocacion.efimeras[0]).toContain('propietario');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('el pipeline de despacho del framework autoriza al propietario en comandos admin', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('pipeline');
    // /config es 'ralph.config': el propietario pasa por el pipeline real.
    const autorizador = autorizadorDe(base);
    const decision = await autorizador.authorize({
      userId: 'propietario', guildId: guild, guildOwnerId: 'propietario',
      requirements: { all: ['ralph.config', 'ralph.ban', 'ralph.emergencia'] },
    });
    expect(decision.allowed).toBe(true);
    // Moderador interno NO recibe ralph.config.
    base.rolesMiembro.set(`${guild}:beto`, ['rol-mod']);
    const decisionMod = await autorizador.authorize({
      userId: 'beto', guildId: guild, guildOwnerId: 'propietario',
      requirements: { all: ['ralph.config'] },
    });
    expect(decisionMod.allowed).toBe(false);
    await base.database.stop();
  });
});

interface Registro {
  readonly efimeras: string[];
  readonly ediciones: unknown[];
}

async function invocarHandler(handler: unknown, interaccion: Record<string, unknown>): Promise<Registro> {
  const registro: Registro = { efimeras: [], ediciones: [] };
  await (handler as { handle: (contexto: unknown) => Promise<void> }).handle({
    interaction: interaccion,
    respond: {
      ephemeralReply: async (m: string | { embeds: unknown[] }) => { registro.efimeras.push(typeof m === 'string' ? m : JSON.stringify(m)); },
      deferUpdate: async () => undefined,
      editReply: async (o: unknown) => { registro.ediciones.push(o); },
      showModal: async () => undefined,
    },
  });
  return registro;
}

describe.skipIf(!pgDisponible)('/start: punto de entrada según estado y nivel', () => {
  async function ejecutarStart(guildId: string, userId: string, opciones: { ownerId?: string; permisosNativos?: string[] } = {}): Promise<RespuestaStart> {
    const comando = comandosRalph.find((c) => c.name === 'start')!;
    const respuestas: (string | { embeds: unknown[] })[] = [];
    await (comando as unknown as { execute: (contexto: unknown) => Promise<void> }).execute({
      interaction: interaccionAutoridad(guildId, userId, opciones),
      respond: { ephemeralReply: async (m: string | { embeds: unknown[] }) => { respuestas.push(m); } },
    });
    return { primera: respuestas[0]! };
  }

  interface RespuestaStart {
    readonly primera: string | { embeds: unknown[] };
  }

  const texto = (r: RespuestaStart): string => (typeof r.primera === 'string' ? r.primera : JSON.stringify(r.primera));

  it('servidor sin configurar: el propietario recibe el asistente (paso 1)', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('start-propietario');
    const r = await ejecutarStart(guild, 'propietario', { ownerId: 'propietario' });
    expect((r.primera as { embeds: unknown[] }).embeds).toHaveLength(1);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('servidor sin configurar: un Administrador nativo también; un miembro normal recibe aviso público', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('start-mixto');
    const admin = await ejecutarStart(guild, 'dana', { ownerId: 'propietario', permisosNativos: ['Administrator'] });
    expect((admin.primera as { embeds: unknown[] }).embeds).toHaveLength(1);
    const normal = await ejecutarStart(guild, 'carol', { ownerId: 'propietario' });
    expect(texto(normal)).toContain('propietario del servidor');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('configuración incompleta: el asistente se continúa sin duplicar (fila única)', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('start-continuar');
    await base.reposConfig.aplicar(guild, { adminRoles: ['rol-admin'] }); // incompleta
    const r = await ejecutarStart(guild, 'propietario', { ownerId: 'propietario' });
    expect((r.primera as { embeds: unknown[] }).embeds).toHaveLength(1);
    // El asistente es idempotente: sigue existiendo una sola fila.
    expect(await base.database.getClient().ralphGuildConfig.count({ where: { guildId: guild } })).toBe(1);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('configurado: los niveles de Ralph ven el resumen; sin nivel, explicación pública', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('start-resumen');
    await configurarServidor(base.reposConfig, guild);
    base.rolesMiembro.set(`${guild}:beto`, ['rol-mod']);
    const moderador = await ejecutarStart(guild, 'beto', { ownerId: 'propietario' });
    const resumen = texto(moderador);
    expect(resumen).toContain('estado del servidor');
    expect(resumen).toContain('Protección');
    // Sin información administrativa para el miembro sin nivel.
    const nadie = await ejecutarStart(guild, 'dana', { ownerId: 'propietario' });
    const publico = texto(nadie);
    expect(publico).toContain('Ralph');
    expect(publico).not.toContain('Roles');
    expect(publico).not.toContain('admin');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('sin servidor (DM): respuesta correcta sin error', async () => {
    const base = await baseRalph();
    const comando = comandosRalph.find((c) => c.name === 'start')!;
    const respuestas: string[] = [];
    await (comando as unknown as { execute: (contexto: unknown) => Promise<void> }).execute({
      interaction: { guildId: null, guild: null, user: { id: 'dana' }, options: {} },
      respond: { ephemeralReply: async (m: string) => { respuestas.push(m); } },
    });
    expect(respuestas[0]).toContain('dentro de servidores');
    await base.database.stop();
  });
});
