import { describe, expect, it, vi } from 'vitest';
import { isTcpHostOpen } from '../../../../test/helpers/service-probe';
import { comandosRalph } from '../src/comandos/registro';
import { entradasAyuda } from '../src/comandos/registro';
import { createPermissionManager } from '@framework/core';
import { POLITICAS, validarEscalones } from '../src/persistencia/repositorio-config';
import { asistenteCancelar, asistenteCanal, asistenteExcepcionesOmitir, asistenteGuardar, asistenteRoles, asistenteSanciones } from '../src/interacciones/asistente';
import { asistenteExcepciones, asistentePersonalizada } from '../src/interacciones/asistente-formularios';
import { configCanal, configCanalOmitir, configNivel, configPersonalizada, configRoles, configSanciones, configExcepcionesModal } from '../src/interacciones/config-handlers';
import { baseRalph, configurarServidor, guildDePrueba, limpiarServidor, servidorFake } from './helpers';
import { autorizadorDe, type BaseRalph } from './helpers';
import { nivelSuficiente } from '../src/ayuda';
import type { Escalon } from '../src/tipos';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);

type Respuesta = string | { embeds: unknown[]; components?: unknown[] };

interface RegistroLlamada {
  readonly tipo: 'efimera' | 'defer' | 'edicion' | 'modal';
  readonly valor: unknown;
}

async function invocar(handler: unknown, interaction: Record<string, unknown>): Promise<RegistroLlamada[]> {
  const registro: RegistroLlamada[] = [];
  await (handler as { handle: (contexto: unknown) => Promise<void> }).handle({
    interaction,
    respond: {
      ephemeralReply: async (m: Respuesta) => { registro.push({ tipo: 'efimera', valor: m }); },
      deferUpdate: async () => { registro.push({ tipo: 'defer', valor: null }); },
      editReply: async (o: unknown) => { registro.push({ tipo: 'edicion', valor: o }); },
      showModal: async (o: unknown) => { registro.push({ tipo: 'modal', valor: o }); },
    },
  });
  return registro;
}

function interaccionSeleccion(guildId: string, valores: string[] = [], userId = 'admin'): Record<string, unknown> {
  return { guildId, user: { id: userId }, values: valores };
}

function interaccionModal(guildId: string, campos: Record<string, string>, userId = 'admin'): Record<string, unknown> {
  return {
    guildId,
    user: { id: userId },
    fields: { getTextInputValue: (id: string) => campos[id] ?? '' },
  };
}

function interaccionComando(guildId: string, valores: Record<string, unknown> = {}, userId = 'ana'): Record<string, unknown> {
  return {
    guild: servidorFake(guildId),
    guildId,
    client: { channels: { fetch: vi.fn(async () => { throw new Error('sin canal'); }) }, on: vi.fn(), once: vi.fn(), off: vi.fn() },
    channel: null,
    user: { id: userId, tag: `${userId}#0000` },
    options: {
      getUser: (n: string) => valores[`user:${n}`] ?? null,
      getString: (n: string) => valores[`string:${n}`] ?? null,
      getInteger: (n: string) => valores[`int:${n}`] ?? null,
      getChannel: (n: string) => valores[`channel:${n}`] ?? null,
      getSubcommand: () => null,
      getSubcommandGroup: () => null,
    },
  };
}

async function ejecutarComando(nombre: string, interaction: Record<string, unknown>): Promise<Respuesta[]> {
  const comando = comandosRalph.find((c) => c.name === nombre);
  const respuestas: Respuesta[] = [];
  await (comando as unknown as { execute: (contexto: unknown) => Promise<void> }).execute({
    interaction,
    respond: { ephemeralReply: async (m: Respuesta) => { respuestas.push(m); } },
  });
  return respuestas;
}

function textoDe(respuesta: Respuesta): string {
  return typeof respuesta === 'string' ? respuesta : JSON.stringify(respuesta);
}

describe.skipIf(!pgDisponible)('autorización de Ralph por niveles de rol', () => {
  it('los niveles conceden exactamente sus permisos; el Administrador nativo concede admin', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('niveles-permiso');
    await configurarServidor(base.reposConfig, guild);
    const autorizador = autorizadorDe(base);
    base.rolesMiembro.set(`${guild}:ana`, ['rol-admin']);
    base.rolesMiembro.set(`${guild}:beto`, ['rol-mod']);
    base.rolesMiembro.set(`${guild}:carol`, ['rol-ayudante']);
    base.rolesMiembro.set(`${guild}:dana`, ['rol-cualquiera']);

    expect((await autorizador.authorize({ userId: 'ana', guildId: guild, requirements: { all: ['ralph.config'] } })).allowed).toBe(true);
    expect((await autorizador.authorize({ userId: 'beto', guildId: guild, requirements: { all: ['ralph.config'] } })).allowed).toBe(false);
    expect((await autorizador.authorize({ userId: 'beto', guildId: guild, requirements: { all: ['ralph.ban'] } })).allowed).toBe(true);
    expect((await autorizador.authorize({ userId: 'carol', guildId: guild, requirements: { all: ['ralph.warn'] } })).allowed).toBe(true);
    expect((await autorizador.authorize({ userId: 'carol', guildId: guild, requirements: { all: ['ralph.ban'] } })).allowed).toBe(false);
    expect((await autorizador.authorize({ userId: 'dana', guildId: guild, requirements: { all: ['ralph.warn'] } })).allowed).toBe(false);

    // Un Administrador nativo de Discord sin rol de Ralph: Administrador de
    // Ralph (autoridad nativa de esta entrega); el permiso suelto no.
    const decision = await autorizador.authorize({
      userId: 'dana', guildId: guild, requirements: { all: ['ralph.ban'] }, discordPermissions: ['Administrator'],
    });
    expect(decision.allowed).toBe(true);
    const permisoSuelto = await autorizador.authorize({
      userId: 'dana', guildId: guild, requirements: { all: ['ralph.ban'] }, discordPermissions: ['BanMembers'],
    });
    expect(permisoSuelto.allowed).toBe(false);

    // Sin servidor no hay roles que evaluar.
    expect((await autorizador.authorize({ userId: 'ana', guildId: null, requirements: { all: ['ralph.ban'] } })).allowed).toBe(false);
    await base.database.stop();
  });

  it('un fallo del proveedor deniega con resultado provider-error (fail-closed)', async () => {
    const manager = createPermissionManager({
      provider: { getGrants: async () => { throw new Error('base caída'); } },
      logger: { warn: () => undefined, error: () => undefined, info: () => undefined, debug: () => undefined } as never,
      botId: 'ralph-test',
    });
    const decision = await manager.authorize({ userId: 'ana', guildId: 'g', requirements: { all: ['ralph.ban'] } });
    expect(decision.allowed).toBe(false);
    expect(decision.outcome).toBe('provider-error');
  });
});

describe.skipIf(!pgDisponible)('/setup: asistente guiado cancelable', () => {
  it('arranca solo sin configuración y recorre los pasos hasta activarla', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('setup-flujo');
    const arranque = await ejecutarComando('setup', interaccionComando(guild));
    expect((arranque[0] as { embeds: unknown[]; components: unknown[] }).embeds).toHaveLength(1);
    expect((arranque[0] as { components: unknown[] }).components.length).toBeGreaterThan(0);

    await invocar(asistenteRoles[0], interaccionSeleccion(guild, ['rol-admin-nuevo']));
    await invocar(asistenteRoles[1], interaccionSeleccion(guild, ['rol-mod-nuevo']));
    await invocar(asistenteRoles[2], interaccionSeleccion(guild, []));
    await invocar(asistenteCanal, interaccionSeleccion(guild, ['canal-log']));
    await invocar(asistenteSanciones, interaccionSeleccion(guild, ['estandar']));

    let config = await base.reposConfig.leer(guild);
    expect(config).toMatchObject({
      adminRoles: ['rol-admin-nuevo'], moderatorRoles: ['rol-mod-nuevo'], helperRoles: [],
      logChannelId: 'canal-log', setupComplete: false,
    });
    expect(config?.escalones).toEqual(POLITICAS.estandar);

    await invocar(asistenteExcepcionesOmitir, interaccionSeleccion(guild, []));
    await invocar(asistenteGuardar, interaccionSeleccion(guild, []));
    config = await base.reposConfig.leer(guild);
    expect(config?.setupComplete).toBe(true);
    const caso = await base.database.getClient().ralphCase.findFirst({ where: { guildId: guild } });
    expect(caso).toMatchObject({ type: 'config', moderatorId: 'admin', outcome: 'success', status: 'applied' });

    // La invalidación hace inmediato el efecto del nuevo rol de administrador.
    base.rolesMiembro.set(`${guild}:nuevo`, ['rol-admin-nuevo']);
    expect(await base.proveedor.nivelDe(guild, 'nuevo')).toBe('admin');

    const yaConfigurado = await ejecutarComando('setup', interaccionComando(guild));
    expect(textoDe(yaConfigurado[0]!)).toContain('ya tiene Ralph configurado');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('cancelar descarta la configuración en curso; la activa no se toca', async () => {
    const base = await baseRalph();
    const incompleta = guildDePrueba('setup-cancelar');
    await base.reposConfig.aplicar(incompleta, { adminRoles: ['rol-x'] });
    const descartada = await invocar(asistenteCancelar, interaccionSeleccion(incompleta));
    expect(textoDe(descartada.at(-1)!.valor as string)).toContain('no quedó ninguna configuración parcial');
    expect(await base.reposConfig.leer(incompleta)).toBeNull();

    const activa = guildDePrueba('setup-cancelar-activa');
    await configurarServidor(base.reposConfig, activa);
    const intacta = await invocar(asistenteCancelar, interaccionSeleccion(activa));
    expect(textoDe(intacta.at(-1)!.valor as string)).toContain('no se ha tocado');
    expect((await base.reposConfig.leer(activa))?.setupComplete).toBe(true);
    await limpiarServidor(base, activa);
    await limpiarServidor(base, incompleta);
    await base.database.stop();
  });

  it('guardar exige al menos un rol de Administrador: nada queda a medias', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('setup-sin-admin');
    await base.reposConfig.aplicar(guild, { adminRoles: [], moderatorRoles: ['rol-mod'], escalones: POLITICAS.ninguna });
    const rechazo = await invocar(asistenteGuardar, interaccionSeleccion(guild));
    expect(textoDe(rechazo[0]!.valor as string)).toContain('Sin roles de Administrador');
    expect((await base.reposConfig.leer(guild))?.setupComplete).toBe(false);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('la política personalizada se valida paso a paso antes de guardarse', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('setup-personalizada');
    await base.reposConfig.aplicar(guild, { adminRoles: ['rol-a'] });
    const valida = await invocar(asistentePersonalizada, interaccionModal(guild, {
      'paso-2': 'timeout 10m', 'paso-3': 'kick', 'paso-4': '', 'paso-5': 'ban',
    }));
    expect(valida[0]?.tipo).not.toBe('efimera');
    const escalones = (await base.reposConfig.leer(guild))?.escalones;
    expect(escalones).toEqual([
      { at: 1, action: 'none' }, { at: 2, action: 'timeout', durationMs: 600_000 }, { at: 3, action: 'kick' }, { at: 5, action: 'ban' },
    ] as Escalon[]);

    const invalida = await invocar(asistentePersonalizada, interaccionModal(guild, { 'paso-2': 'expulsión total' }));
    expect(textoDe(invalida[0]!.valor as string)).toContain('no se entiende');
    expect((await base.reposConfig.leer(guild))?.escalones).toEqual(escalones); // sin cambio

    const excesiva = await invocar(asistentePersonalizada, interaccionModal(guild, { 'paso-2': 'timeout 29d' }));
    expect(textoDe(excesiva[0]!.valor as string)).toContain('28 días');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('las excepciones aceptan menciones e ids; un valor inválido no guarda nada', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('setup-excepciones');
    await base.reposConfig.aplicar(guild, { adminRoles: ['rol-a'] });
    const validas = await invocar(asistenteExcepciones, interaccionModal(guild, {
      usuarios: '<@123456789012345678>, <@!987654321098765432>',
      roles: '',
      canales: '111111111111111111 222222222222222222',
    }));
    expect(validas[0]?.tipo).not.toBe('efimera');
    expect(await base.reposConfig.leer(guild)).toMatchObject({
      excludedUsers: ['123456789012345678', '987654321098765432'],
      excludedRoles: [],
      excludedChannels: ['111111111111111111', '222222222222222222'],
    });

    const invalidas = await invocar(asistenteExcepciones, interaccionModal(guild, { usuarios: 'no-es-un-id', roles: '', canales: '' }));
    expect(textoDe(invalidas[0]!.valor as string)).toContain('id válido');
    expect((await base.reposConfig.leer(guild))?.excludedUsers).toEqual(['123456789012345678', '987654321098765432']);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });
});

describe.skipIf(!pgDisponible)('/config: gestión de la configuración activa', () => {
  it('cambiar roles por nivel registra el caso de configuración e invalida la autorización', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('config-roles');
    await configurarServidor(base.reposConfig, guild);
    await invocar(configNivel, interaccionSeleccion(guild, ['admin']));
    await invocar(configRoles[0], interaccionSeleccion(guild, ['rol-nuevo-admin']));
    expect(await base.reposConfig.leer(guild)).toMatchObject({ adminRoles: ['rol-nuevo-admin'] });
    const caso = await base.database.getClient().ralphCase.findFirst({ where: { guildId: guild, type: 'config' } });
    expect(caso).toMatchObject({ outcome: 'success', status: 'applied' });
    base.rolesMiembro.set(`${guild}:nuevo`, ['rol-nuevo-admin']);
    expect(await base.proveedor.nivelDe(guild, 'nuevo')).toBe('admin');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('el nivel de Administrador no puede quedarse sin roles', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('config-roles-vacios');
    await configurarServidor(base.reposConfig, guild);
    const rechazo = await invocar(configRoles[0], interaccionSeleccion(guild, []));
    expect(textoDe(rechazo[0]!.valor as string)).toContain('Sin roles de Administrador');
    expect((await base.reposConfig.leer(guild))?.adminRoles).toEqual(['rol-admin']);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('canal de registros: alta, baja y políticas predefinidas o personalizadas', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('config-canal');
    await configurarServidor(base.reposConfig, guild);
    await invocar(configCanal, interaccionSeleccion(guild, ['canal-nuevo']));
    expect((await base.reposConfig.leer(guild))?.logChannelId).toBe('canal-nuevo');
    await invocar(configCanalOmitir, interaccionSeleccion(guild, []));
    expect((await base.reposConfig.leer(guild))?.logChannelId).toBeNull();

    await invocar(configSanciones, interaccionSeleccion(guild, ['estricta']));
    expect((await base.reposConfig.leer(guild))?.escalones).toEqual(POLITICAS.estricta);
    await invocar(configSanciones, interaccionSeleccion(guild, ['personalizada']));
    expect((await base.reposConfig.leer(guild))?.escalones).toEqual(POLITICAS.estricta); // solo abre formulario
    const desconocida = await invocar(configSanciones, interaccionSeleccion(guild, ['no-existe']));
    expect(textoDe(desconocida[0]!.valor as string)).toContain('Política desconocida');

    await invocar(configPersonalizada, interaccionModal(guild, { 'paso-2': 'timeout 30m', 'paso-3': '', 'paso-4': '', 'paso-5': '' }));
    expect((await base.reposConfig.leer(guild))?.escalones).toEqual([
      { at: 1, action: 'none' }, { at: 2, action: 'timeout', durationMs: 1_800_000 },
    ] as Escalon[]);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('las excepciones desde /config reemplazan las listas completas', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('config-excepciones');
    await configurarServidor(base.reposConfig, guild, { excludedUsers: ['111111111111111111'] });
    await invocar(configExcepcionesModal, interaccionModal(guild, {
      usuarios: '333333333333333333', roles: '444444444444444444', canales: '',
    }));
    expect(await base.reposConfig.leer(guild)).toMatchObject({
      excludedUsers: ['333333333333333333'], excludedRoles: ['444444444444444444'], excludedChannels: [],
    });
    const invalidas = await invocar(configExcepcionesModal, interaccionModal(guild, { usuarios: '12', roles: '', canales: '' }));
    expect(textoDe(invalidas[0]!.valor as string)).toContain('id válido');
    expect((await base.reposConfig.leer(guild))?.excludedUsers).toEqual(['333333333333333333']);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('los subcomandos muestran el estado real y exigen configuración previa', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('config-status');
    await configurarServidor(base.reposConfig, guild, { logChannelId: 'canal-log' });
    const subcomandos = (comandosRalph.find((c) => c.name === 'config') as unknown as {
      subcommands: Record<string, (contexto: unknown) => Promise<void>>;
    }).subcommands;

    const pendiente = guildDePrueba('config-status-pendiente');
    const sinConfigurar = await ejecutarSub(subcomandos, 'status', interaccionComando(pendiente));
    expect(textoDe(sinConfigurar[0]!)).toContain('/setup primero');

    const estado = await ejecutarSub(subcomandos, 'status', interaccionComando(guild));
    const embed = (estado[0] as { embeds: [{ data: { fields: { name: string; value: string }[] } }] }).embeds[0].data;
    const valores = Object.fromEntries(embed.fields.map((f) => [f.name, f.value]));
    expect(valores['Configuración']).toBe('completa y activa');
    expect(valores['Canal de registros']).toBe('<#canal-log>');
    await limpiarServidor(base, guild);
    await limpiarServidor(base, pendiente);
    await base.database.stop();
  });

  async function ejecutarSub(
    subcomandos: Record<string, (contexto: unknown) => Promise<void>>,
    nombre: string,
    interaction: Record<string, unknown>,
  ): Promise<Respuesta[]> {
    const respuestas: Respuesta[] = [];
    await subcomandos[nombre]!({
      interaction,
      respond: { ephemeralReply: async (m: Respuesta) => { respuestas.push(m); } },
    });
    return respuestas;
  }
});

describe.skipIf(!pgDisponible)('/help: ayuda generada desde los metadatos reales', () => {
  async function ayudaPara(base: BaseRalph, guild: string, userId: string, roles: string[], consulta?: string): Promise<string> {
    base.rolesMiembro.set(`${guild}:${userId}`, roles);
    const respuestas = await ejecutarComando('help', interaccionComando(guild, { 'string:comando': consulta }, userId));
    const primera = respuestas[0]!;
    if (typeof primera === 'string') {
      return primera;
    }
    const embed = (primera as { embeds: [{ data: unknown }] }).embeds[0].data as Record<string, unknown>;
    return JSON.stringify(embed);
  }

  it('cada nivel ve solo lo suyo; sin nivel solo se indica el /setup pendiente', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('help-niveles');
    await configurarServidor(base.reposConfig, guild);

    // Resúmenes distintivos: el pie de página menciona /setup para todos.
    const admin = await ayudaPara(base, guild, 'ana', ['rol-admin']);
    expect(admin).toContain('Expulsa permanentemente'); // /ban
    expect(admin).toContain('Consulta y modifica la configuración'); // /config
    expect(admin).toContain('Asistente paso a paso'); // /setup

    const moderador = await ayudaPara(base, guild, 'beto', ['rol-mod']);
    expect(moderador).toContain('Expulsa permanentemente');
    expect(moderador).not.toContain('Consulta y modifica la configuración');
    expect(moderador).not.toContain('Asistente paso a paso');

    const ayudante = await ayudaPara(base, guild, 'carol', ['rol-ayudante']);
    expect(ayudante).toContain('Registra una advertencia');
    expect(ayudante).toContain('Listado de comandos'); // /help (nivel todos)
    expect(ayudante).not.toContain('Expulsa permanentemente');
    expect(ayudante).not.toContain('Elimina hasta 100 mensajes');

    const nadie = await ayudaPara(base, guild, 'dana', []);
    expect(nadie).toContain('Listado de comandos'); // único comando visible sin nivel
    expect(nadie).not.toContain('Expulsa permanentemente');
    expect(nadie).not.toContain('Consulta y modifica la configuración');

    const sinConfigurar = guildDePrueba('help-sin-config');
    const aviso = await ayudaPara(base, sinConfigurar, 'dana', []);
    expect(aviso).toContain('no tiene Ralph configurado');
    expect(aviso).not.toContain('/ban');
    await limpiarServidor(base, sinConfigurar);

    const detalleAyudante = await ayudaPara(base, guild, 'carol', ['rol-ayudante'], 'ban');
    expect(detalleAyudante).toContain('no está disponible');
    const detallePermitido = await ayudaPara(base, guild, 'carol', ['rol-ayudante'], 'warn');
    expect(detallePermitido).toContain('advertencia');
    const desconocido = await ayudaPara(base, guild, 'ana', ['rol-admin'], 'no-existe');
    expect(desconocido).toContain('no conoce el comando');
    await limpiarServidor(base, guild);
    await base.database.stop();
  });
});

describe.skipIf(!pgDisponible)('repositorio de configuración y aislamiento por servidor', () => {
  it('leer valida la política almacenada y aplicar guarda campos parciales', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('repo-config');
    await base.reposConfig.aplicar(guild, { adminRoles: ['rol-a'] });
    await base.reposConfig.aplicar(guild, { logChannelId: 'canal-x' });
    const config = await base.reposConfig.leer(guild);
    expect(config).toMatchObject({ adminRoles: ['rol-a'], logChannelId: 'canal-x', setupComplete: false });

    // La base devuelve escalones crudos escalares: la validación ocurre al leer.
    await base.reposConfig.aplicar(guild, { escalones: [{ at: 2, action: 'kick' }, { at: 1, action: 'none' }] });
    expect((await base.reposConfig.leer(guild))?.escalones).toEqual([{ at: 1, action: 'none' }, { at: 2, action: 'kick' }]);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });

  it('dos servidores guardan configuraciones independientes', async () => {
    const base = await baseRalph();
    const a = guildDePrueba('iso-a');
    const b = guildDePrueba('iso-b');
    await configurarServidor(base.reposConfig, a, { adminRoles: ['admin-a'], excludedUsers: ['u-a'] });
    await configurarServidor(base.reposConfig, b, { adminRoles: ['admin-b'] });
    const ca = await base.reposConfig.leer(a);
    const cb = await base.reposConfig.leer(b);
    expect(ca?.adminRoles).toEqual(['admin-a']);
    expect(cb?.adminRoles).toEqual(['admin-b']);
    expect(ca?.excludedUsers).toEqual(['u-a']);
    expect(cb?.excludedUsers).toEqual([]);
    await limpiarServidor(base, a);
    await limpiarServidor(base, b);
    await base.database.stop();
  });
});

describe('validación de políticas de sanciones (puro)', () => {
  it('rechaza pasos vacíos, duplicados, excesivos y timeouts sin duración', () => {
    expect(() => validarEscalones([], 'prueba')).toThrow();
    expect(() => validarEscalones(Array.from({ length: 11 }, (_, i) => ({ at: i + 1, action: 'none' })), 'prueba')).toThrow();
    expect(() => validarEscalones([{ at: 1, action: 'none' }, { at: 1, action: 'kick' }], 'prueba')).toThrow();
    expect(() => validarEscalones([{ at: 1, action: 'timeout' }], 'prueba')).toThrow();
    expect(() => validarEscalones([{ at: 0, action: 'none' }], 'prueba')).toThrow();
    expect(() => validarEscalones([{ at: 1, action: 'expulsar' } as never], 'prueba')).toThrow();
    expect(() => validarEscalones('no-es-lista', 'prueba')).toThrow();
  });

  it('ordena los pasos y limita la duración del timeout a 28 días', () => {
    const escalones = validarEscalones(
      [{ at: 2, action: 'timeout', durationMs: 30 * 86_400_000 }, { at: 1, action: 'none' }],
      'prueba',
    );
    expect(escalones.map((e) => e.at)).toEqual([1, 2]);
    expect(escalones[1]?.durationMs).toBe(28 * 86_400_000);
  });
});

describe('niveles de ayuda (puro)', () => {
  it('el orden de niveles decide la visibilidad', () => {
    expect(nivelSuficiente('ninguno', 'todos')).toBe(true);
    expect(nivelSuficiente('ayudante', 'todos')).toBe(true);
    expect(nivelSuficiente('ayudante', 'ayudante')).toBe(true);
    expect(nivelSuficiente('ayudante', 'moderador')).toBe(false);
    expect(nivelSuficiente('moderador', 'moderador')).toBe(true);
    expect(nivelSuficiente('admin', 'moderador')).toBe(true);
    expect(nivelSuficiente('ninguno', 'ayudante')).toBe(false);
    // Toda entrada de ayuda de Ralph está cubierta por un nivel declarado.
    for (const entrada of Object.values(entradasAyuda)) {
      expect(['ayudante', 'moderador', 'admin', 'todos']).toContain(entrada.nivelMinimo);
    }
  });
});
