import { describe, expect, it } from 'vitest';
import { isTcpHostOpen } from '../../../../test/helpers/service-probe';
import { crearProveedorPermisosRalph, crearObtenerRolesPorRest } from '../src/proveedor-permisos';
import type { ProveedorPermisosRalph } from '../src/proveedor-permisos';
import { baseRalph, configurarServidor, guildDePrueba } from './helpers';
import { canalExcluido, esInvocante, esPropietario, rechazoDeSancion, textoMotivoRechazo } from '../src/autoridad';
import type { ConfigRalph } from '../src/tipos';
import { PROTECCION_DESACTIVADA } from '../src/proteccion/tipos';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);

describe.skipIf(!pgDisponible)('ProveedorPermisosRalph: autorización por roles del servidor', () => {
  it('sin configuración, nadie está autorizado', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('sin-config');
    await expect(base.proveedor.getGrants({ userId: 'ana', guildId: guild })).resolves.toEqual([]);
    expect(await base.proveedor.nivelDe(guild, 'ana')).toBe('ninguno');
    await base.database.stop();
  });

  it('configuración incompleta tampoco autoriza (fail-closed)', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('incompleta');
    await base.reposConfig.aplicar(guild, { adminRoles: ['rol-admin'] }); // sin completar
    await expect(base.proveedor.getGrants({ userId: 'ana', guildId: guild })).resolves.toEqual([]);
    await base.database.stop();
  });

  it('el rol mapeado concede el nivel; sin datos del miembro no hay concesión', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('niveles');
    await configurarServidor(base.reposConfig, guild);
    base.rolesMiembro.set(`${guild}:ana`, ['rol-admin']);
    base.rolesMiembro.set(`${guild}:beto`, ['rol-mod']);
    base.rolesMiembro.set(`${guild}:carol`, ['rol-ayudante']);
    base.rolesMiembro.set(`${guild}:dana`, []);
    expect(await base.proveedor.nivelDe(guild, 'ana')).toBe('admin');
    expect(await base.proveedor.nivelDe(guild, 'beto')).toBe('moderador');
    expect(await base.proveedor.nivelDe(guild, 'carol')).toBe('ayudante');
    expect(await base.proveedor.nivelDe(guild, 'dana')).toBe('ninguno');
    // Miembro irre recuperable (fetch fallido → null): denegación.
    expect(await base.proveedor.nivelDe(guild, 'desaparecido')).toBe('ninguno');
    // Sin servidor o sin usuario no hay nada que evaluar.
    await expect(base.proveedor.getGrants({ userId: 'ana', guildId: null })).resolves.toEqual([]);
    await expect(base.proveedor.getGrants({ userId: '', guildId: guild })).resolves.toEqual([]);
    await base.database.stop();
  });

  it('un permiso nativo de Discord no concede nivel de Ralph', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('nativo');
    await configurarServidor(base.reposConfig, guild);
    // El rol existe en Discord (p. ej. Administrador) pero no está mapeado.
    base.rolesMiembro.set(`${guild}:dana`, ['rol-administrador-nativo']);
    expect(await base.proveedor.nivelDe(guild, 'dana')).toBe('ninguno');
    await base.database.stop();
  });

  it('los roles de otro servidor no conceden nada aquí (aislamiento)', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('a');
    const otro = guildDePrueba('b');
    await configurarServidor(base.reposConfig, guild);
    base.rolesMiembro.set(`${otro}:ana`, ['rol-admin']); // solo en el otro
    expect(await base.proveedor.nivelDe(guild, 'ana')).toBe('ninguno');
    await base.database.stop();
  });

  it('invalidar hace inmediata la reevaluación tras un cambio de roles', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('invalidar');
    await configurarServidor(base.reposConfig, guild);
    base.rolesMiembro.set(`${guild}:ana`, []);
    expect(await base.proveedor.nivelDe(guild, 'ana')).toBe('ninguno');
    base.rolesMiembro.set(`${guild}:ana`, ['rol-mod']);
    base.proveedor.invalidar(guild);
    expect(await base.proveedor.nivelDe(guild, 'ana')).toBe('moderador');
    await base.database.stop();
  });
});

describe('ProveedorPermisosRalph: fallos de base de datos y de Discord (fail-closed, sin red)', () => {
  const loggerMudo = { warn: () => undefined, error: () => undefined, info: () => undefined, debug: () => undefined } as never;

  function proveedorConBaseRota(): ProveedorPermisosRalph {
    const baseRota = {
      getClient: () => {
        throw new Error('base caída');
      },
    } as never;
    return crearProveedorPermisosRalph({
      database: baseRota,
      obtenerRoles: async () => ['rol-admin'],
      logger: loggerMudo,
    });
  }

  it('si la base de datos falla al leer la configuración, no hay concesiones', async () => {
    const proveedor = proveedorConBaseRota();
    await expect(proveedor.getGrants({ userId: 'ana', guildId: 'g' })).resolves.toEqual([]);
    expect(await proveedor.nivelDe('g', 'ana')).toBe('ninguno');
  });

  it('si la consulta de roles falla, no hay concesiones aunque el usuario tenga rol', async () => {
    const fila = {
      guildId: 'g', adminRoles: ['rol-admin'], moderatorRoles: [], helperRoles: [],
      logChannelId: null, excludedUsers: [], excludedRoles: [], excludedChannels: [],
      escalation: [], setupComplete: true,
    };
    const proveedor = crearProveedorPermisosRalph({
      database: { getClient: () => ({ ralphGuildConfig: { findUnique: async () => fila } }) } as never,
      obtenerRoles: async () => {
        throw new Error('Discord REST caído');
      },
      logger: loggerMudo,
    });
    await expect(proveedor.getGrants({ userId: 'ana', guildId: 'g' })).resolves.toEqual([]);
  });

  it('consultar roles por REST usa el token del bot (constructor sin red)', () => {
    expect(typeof crearObtenerRolesPorRest('token-falso')).toBe('function');
  });
});

describe('autoridad: jerarquía, propietario y excepciones (puro)', () => {
  const servidor = { ownerId: 'propietario' };
  const config: ConfigRalph = {
    guildId: 'g',
    adminRoles: [], moderatorRoles: [], helperRoles: [],
    logChannelId: null,
    excludedUsers: ['vip'], excludedRoles: ['rol-protegido'], excludedChannels: ['canal-vip'],
    escalones: [], protection: PROTECCION_DESACTIVADA, setupComplete: true,
  };
  const moderador = { id: 'mod', user: { bot: false }, roleIds: ['rol-mod'], posicion: 10 };
  const bot = { id: 'bot', user: { bot: true }, roleIds: [], posicion: 50 };
  const objetivo = (id: string, posicion = 1, roleIds: string[] = []) =>
    ({ id, user: { bot: false }, roleIds, posicion });

  it('el propietario está protegido siempre', () => {
    expect(esPropietario(servidor, 'propietario')).toBe(true);
    expect(esPropietario(servidor, 'otro')).toBe(false);
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: objetivo('propietario'), config })).toBe('objetivo-propietario');
  });

  it('ni siquiera una excepción habilita sancionar al propietario', () => {
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: objetivo('propietario', 1, ['rol-protegido']), config })).toBe('objetivo-propietario');
  });

  it('autobloqueo, bots y ambas jerarquías se rechazan', () => {
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: objetivo('mod', 1), config })).toBe('objetivo-mismo');
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: { id: 'bot-x', user: { bot: true }, roleIds: [], posicion: 1 }, config })).toBe('objetivo-bot');
    // Igual posición que el moderador → rechazo (>=).
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: objetivo('jefe', 10), config })).toBe('jerarquia-moderador');
    // Con moderador más alto, el objetivo por encima del bot (pero por
    // debajo del moderador) aísla el rechazo de la jerarquía del bot.
    const moderadorAlto = { id: 'supermod', user: { bot: false }, roleIds: [], posicion: 70 };
    expect(rechazoDeSancion({ servidor, moderadorId: 'supermod', moderador: moderadorAlto, bot, objetivo: objetivo('mega', 55), config })).toBe('jerarquia-bot');
  });

  it('sin moderador resuelto, la jerarquía del moderador no se evalúa pero la del bot sí', () => {
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador: null, bot, objetivo: objetivo('normal'), config })).toBeNull();
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador: null, bot, objetivo: objetivo('mega', 60), config })).toBe('jerarquia-bot');
  });

  it('excluidos por usuario y por rol; canales excluidos', () => {
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: objetivo('vip'), config })).toBe('excluido-usuario');
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: objetivo('x', 1, ['rol-protegido']), config })).toBe('excluido-rol');
    expect(canalExcluido(config, 'canal-vip')).toBe(true);
    expect(canalExcluido(config, 'canal-normal')).toBe(false);
    expect(canalExcluido(null, 'canal-vip')).toBe(false);
  });

  it('sin configuración solo aplican propietario, autobloqueo, bots y jerarquía del bot', () => {
    expect(rechazoDeSancion({ servidor, moderadorId: 'mod', moderador, bot, objetivo: objetivo('vip'), config: null })).toBeNull();
    const moderadorAlto = { id: 'supermod', user: { bot: false }, roleIds: [], posicion: 70 };
    expect(rechazoDeSancion({ servidor, moderadorId: 'supermod', moderador: moderadorAlto, bot, objetivo: objetivo('mega', 55), config: null })).toBe('jerarquia-bot');
  });

  it('el invocante debe coincidir con el moderador declarado', () => {
    expect(esInvocante({ interaccionUserId: 'u1', declaradoId: 'u1' })).toBe(true);
    expect(esInvocante({ interaccionUserId: 'u1', declaradoId: 'u2' })).toBe(false);
  });

  it('los mensajes de rechazo son claros y accionables', () => {
    for (const texto of [textoMotivoRechazo('objetivo-propietario'), textoMotivoRechazo('jerarquia-bot'), textoMotivoRechazo('excluido-usuario')]) {
      expect(texto.length).toBeGreaterThan(10);
    }
    expect(textoMotivoRechazo('jerarquia-bot')).toContain('Ralph');
  });
});
