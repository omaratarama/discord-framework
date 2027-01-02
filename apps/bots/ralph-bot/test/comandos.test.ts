import { describe, expect, it, vi, type Mock } from 'vitest';
import type { Guild, GuildMember } from 'discord.js';
import { isTcpHostOpen } from '../../../../test/helpers/service-probe';
import { comandosRalph } from '../src/comandos/registro';
import { baseRalph, canalFake, clienteFake, configurarServidor, guildDePrueba, limpiarServidor, miembroFake, servidorFake, type BaseRalph } from './helpers';
import type { ConfigRalph } from '../src/tipos';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);

type Respuesta = string | { embeds: unknown[] };

interface Escenario {
  readonly base: BaseRalph;
  readonly guild: string;
  readonly servidor: Guild;
}

/** Miembros habituales: moderador (nivel rol-mod) y objetivo por debajo. */
const MODERADOR = { id: 'mod', roles: ['rol-mod'], posicion: 10 };
const OBJETIVO = { id: 'objetivo', roles: [], posicion: 1 };

async function preparar(nombre: string, campos: Partial<ConfigRalph> = {}, miembros: Record<string, { roles?: string[]; posicion?: number; bot?: boolean; kickFalla?: boolean }> = {}): Promise<Escenario> {
  const base = await baseRalph();
  const guild = guildDePrueba(nombre);
  await configurarServidor(base.reposConfig, guild, campos);
  const mapa: Record<string, GuildMember> = {
    [MODERADOR.id]: miembroFake(MODERADOR.id, { roles: MODERADOR.roles, posicion: MODERADOR.posicion }),
    [OBJETIVO.id]: miembroFake(OBJETIVO.id, { roles: OBJETIVO.roles, posicion: OBJETIVO.posicion }),
    ...Object.fromEntries(Object.entries(miembros).map(([id, o]) => [id, miembroFake(id, o)])),
  };
  const servidor = servidorFake(guild, { ownerId: 'propietario', miembros: mapa });
  return { base, guild, servidor };
}

function usuario(id: string, tag = `${id}#0000`, bot = false): { id: string; tag: string; bot: boolean } {
  return { id, tag, bot };
}

/** Interacción de comando falsa con opciones y canal por defecto. */
function interaccionDe(escenario: Escenario, valores: Record<string, unknown>, extras: { userId?: string; canal?: unknown; cliente?: unknown } = {}): Record<string, unknown> {
  return {
    guild: escenario.servidor,
    guildId: escenario.guild,
    client: extras.cliente ?? clienteFake(),
    channel: extras.canal ?? null,
    user: usuario(extras.userId ?? MODERADOR.id),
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

async function ejecutar(nombre: string, interaccion: Record<string, unknown>): Promise<Respuesta[]> {
  const comando = comandosRalph.find((c) => c.name === nombre);
  if (comando === undefined) {
    throw new Error(`El comando '${nombre}' no existe en el registro.`);
  }
  const respuestas: Respuesta[] = [];
  await (comando as unknown as { execute: (contexto: unknown) => Promise<void> }).execute({
    interaction: interaccion,
    respond: { ephemeralReply: async (m: Respuesta) => { respuestas.push(m); } },
  });
  return respuestas;
}

async function casos(escenario: Escenario, tipo?: string): Promise<readonly Record<string, unknown>[]> {
  const cliente = escenario.base.database.getClient();
  return (await cliente.ralphCase.findMany({
    where: tipo !== undefined ? { guildId: escenario.guild, type: tipo } : { guildId: escenario.guild },
    orderBy: { caseNumber: 'asc' },
  })) as unknown as readonly Record<string, unknown>[];
}

async function numCasos(escenario: Escenario): Promise<number> {
  return (await casos(escenario)).length;
}

function texto(respuesta: Respuesta): string {
  return typeof respuesta === 'string' ? respuesta : JSON.stringify((respuesta.embeds[0] as { data: unknown }).data ?? {});
}

/** Canal de prueba con las acciones grabables accesibles con tipos. */
interface CanalPrueba {
  readonly id: string;
  readonly bulkDelete: Mock;
  readonly setRateLimitPerUser: Mock;
  readonly permissionOverwrites: { readonly edit: Mock };
}

const canalModerable = (guild: string, opts: { borrados?: number; falla?: boolean } = {}): CanalPrueba =>
  canalFake(`canal-${guild}`, guild, opts) as unknown as CanalPrueba;

describe.skipIf(!pgDisponible)('comandos de moderación de Ralph', () => {
  it('el registro contiene exactamente los 18 comandos con permiso ralph.*', () => {
    expect(comandosRalph.map((c) => c.name)).toEqual([
      'ban', 'unban', 'kick', 'timeout', 'untimeout', 'warn', 'warnings', 'clearwarnings',
      'purge', 'slowmode', 'lock', 'unlock', 'setup', 'start', 'config', 'help', 'emergencia', 'alertas',
    ]);
    for (const comando of comandosRalph) {
      const permisos = (comando as unknown as { permissions?: readonly string[] }).permissions;
      if (comando.name === 'help' || comando.name === 'start') {
        expect(permisos === undefined || permisos.length === 0).toBe(true); // nivel propio: visible para todos
        continue;
      }
      expect(permisos?.length ?? 0).toBeGreaterThan(0);
      expect(permisos!.every((p) => p.startsWith('ralph.'))).toBe(true);
    }
  });

  it('/ban: aplica el baneo real, registra el caso y audita en el canal', async () => {
    const canalAuditoria = { isTextBased: () => true, send: vi.fn() };
    const esc = await preparar('ban-ok', { logChannelId: 'canal-reg' });
    const cliente = clienteFake(canalAuditoria);
    const respuestas = await ejecutar('ban', interaccionDe(esc, {
      'user:usuario': usuario('objetivo'),
      'string:motivo': 'spam repetido',
      'int:borrar-mensajes': 2,
    }, { cliente }));
    expect(texto(respuestas[0]!)).toContain('baneado');
    expect(esc.servidor.members.ban).toHaveBeenCalledWith('objetivo', expect.objectContaining({ reason: 'spam repetido' }));
    const filas = await casos(esc, 'ban');
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      caseNumber: 1, moderatorId: 'mod', targetId: 'objetivo', outcome: 'success', status: 'applied', reason: 'spam repetido',
    });
    expect((filas[0] as { metadata: { borrarDias: number } }).metadata.borrarDias).toBe(2);
    expect((canalAuditoria.send as unknown as Mock).mock.calls.length).toBe(1);
    expect(((canalAuditoria.send as unknown as Mock).mock.calls[0]![0] as { embeds: unknown[] }).embeds).toHaveLength(1);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/ban: rechaza por jerarquía, propietario y excluidos sin registrar nada', async () => {
    const esc = await preparar('ban-rechazos', { excludedUsers: ['vip'] }, { jefe: { posicion: 10 } });
    const invocaciones = [
      { 'user:usuario': usuario('jefe') }, // igual posición que el moderador
      { 'user:usuario': usuario('propietario') },
      { 'user:usuario': usuario('vip') },
      { 'user:usuario': usuario('mod') }, // sí mismo
    ];
    for (const valores of invocaciones) {
      const respuestas = await ejecutar('ban', interaccionDe(esc, valores));
      expect(texto(respuestas[0]!)).not.toContain('baneado');
    }
    expect(await numCasos(esc)).toBe(0);
    expect((esc.servidor.members.ban as Mock).mock.calls).toHaveLength(0);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/unban: retira el baneo por id (con formato de mención) y registra revertido', async () => {
    const esc = await preparar('unban-ok');
    const respuestas = await ejecutar('unban', interaccionDe(esc, {
      'string:usuario-id': '<@123456789012345678>',
      'string:motivo': 'apelación aceptada',
    }));
    expect(texto(respuestas[0]!)).toContain('Baneo retirado');
    expect(esc.servidor.bans.remove).toHaveBeenCalledWith('123456789012345678', 'apelación aceptada');
    const filas = await casos(esc, 'unban');
    expect(filas[0]).toMatchObject({ targetId: '123456789012345678', outcome: 'success', status: 'reverted', moderatorId: 'mod' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/unban: id inválido no registra ni llama a Discord; fallo de API queda como caso fallido', async () => {
    const esc = await preparar('unban-neg');
    const invalida = await ejecutar('unban', interaccionDe(esc, { 'string:usuario-id': 'no-es-un-id' }));
    expect(texto(invalida[0]!)).toContain('id de Discord válido');
    expect(await numCasos(esc)).toBe(0);
    expect((esc.servidor.bans.remove as Mock).mock.calls).toHaveLength(0);

    (esc.servidor.bans.remove as Mock).mockRejectedValueOnce(new Error('Unknown Ban'));
    const fallida = await ejecutar('unban', interaccionDe(esc, { 'string:usuario-id': '123456789012345678' }));
    expect(texto(fallida[0]!)).toContain('rechazó');
    const filas = await casos(esc, 'unban');
    expect(filas[0]).toMatchObject({ outcome: 'failed', status: 'failed' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/kick: expulsa y registra; ausente y propietario se rechazan; fallo de API queda fallido', async () => {
    const esc = await preparar('kick', {}, { propietario: { posicion: 100 } });
    const ok = await ejecutar('kick', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'trolling' }));
    expect(texto(ok[0]!)).toContain('expulsado');
    expect(esc.servidor.members.fetch).toHaveBeenCalledWith('objetivo');
    const miembroObjetivo = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    expect((miembroObjetivo.kick as Mock).mock.calls).toHaveLength(1);
    expect((await casos(esc, 'kick'))[0]).toMatchObject({ outcome: 'success', status: 'applied', targetId: 'objetivo' });

    const ausente = await ejecutar('kick', interaccionDe(esc, { 'user:usuario': usuario('fantasma') }));
    expect(texto(ausente[0]!)).toContain('No se pudo encontrar');
    const propietario = await ejecutar('kick', interaccionDe(esc, { 'user:usuario': usuario('propietario') }));
    expect(texto(propietario[0]!)).toContain('propietario');

    const esc2 = await preparar('kick-fallo', {}, { victima: { kickFalla: true } });
    const fallida = await ejecutar('kick', interaccionDe(esc2, { 'user:usuario': usuario('victima') }));
    expect(texto(fallida[0]!)).toContain('rechazó la expulsión');
    expect((await casos(esc2, 'kick'))[0]).toMatchObject({ outcome: 'failed', status: 'failed' });
    await limpiarServidor(esc2.base, esc2.guild);
    await esc2.base.database.stop();
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/timeout: duración válida aísla y persiste la duración; inválida y 28d+ se rechazan antes de actuar', async () => {
    const esc = await preparar('timeout-ok');
    const ok = await ejecutar('timeout', interaccionDe(esc, {
      'user:usuario': usuario('objetivo'), 'string:duracion': '10m', 'string:motivo': 'calma',
    }));
    expect(texto(ok[0]!)).toContain('aislado');
    const miembro = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    expect((miembro.timeout as Mock).mock.calls).toHaveLength(1);
    expect((miembro.timeout as Mock).mock.calls[0]![0]).toBe(600_000);
    expect((await casos(esc, 'timeout'))[0]).toMatchObject({ outcome: 'success', status: 'active', durationMs: 600_000n });

    for (const duracion of ['10x', 'm5', '0']) {
      const respuestas = await ejecutar('timeout', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:duracion': duracion }));
      expect(texto(respuestas[0]!)).toContain('Duración inválida');
    }
    const excedida = await ejecutar('timeout', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:duracion': '30d' }));
    expect(texto(excedida[0]!)).toContain('máximo');
    expect(await numCasos(esc)).toBe(1); // solo el caso de éxito
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/timeout: propietario protegido y fallo de Discord queda como caso fallido', async () => {
    const esc = await preparar('timeout-neg', {}, { propietario: { posicion: 100 }, victima: {} });
    const protegido = await ejecutar('timeout', interaccionDe(esc, { 'user:usuario': usuario('propietario'), 'string:duracion': '10m' }));
    expect(texto(protegido[0]!)).toContain('propietario');
    expect(await numCasos(esc)).toBe(0);

    const miembroVictima = (await (esc.servidor.members.fetch as Mock)('victima')) as GuildMember;
    (miembroVictima.timeout as Mock).mockRejectedValueOnce(new Error('Missing Permissions'));
    const fallida = await ejecutar('timeout', interaccionDe(esc, { 'user:usuario': usuario('victima'), 'string:duracion': '5m' }));
    expect(texto(fallida[0]!)).toContain('rechazó el timeout');
    expect((await casos(esc, 'timeout'))[0]).toMatchObject({ outcome: 'failed', status: 'failed' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/untimeout: libera al usuario y registra revertido; ausente se rechaza', async () => {
    const esc = await preparar('untimeout');
    const ok = await ejecutar('untimeout', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'cumplió' }));
    expect(texto(ok[0]!)).toContain('liberado');
    const miembro = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    expect((miembro.timeout as Mock).mock.calls[0]![0]).toBeNull();
    expect((await casos(esc, 'untimeout'))[0]).toMatchObject({ outcome: 'success', status: 'reverted' });

    const ausente = await ejecutar('untimeout', interaccionDe(esc, { 'user:usuario': usuario('fantasma') }));
    expect(texto(ausente[0]!)).toContain('No se pudo encontrar');
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/warn: registra advertencia activa y aplica la escalada configurada', async () => {
    const esc = await preparar('warn-escalada');
    // Escalera de configurarServidor: 1 → nada, 2 → timeout 300 s, 3 → kick.
    const primera = await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'primera' }));
    expect(texto(primera[0]!)).toContain('Advertencia registrada');
    let filas = await casos(esc);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ type: 'warn', outcome: 'success', status: 'active', targetId: 'objetivo' });

    const segunda = await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'segunda' }));
    expect(texto(segunda[0]!)).toContain('Sanción progresiva');
    filas = await casos(esc);
    expect(filas).toHaveLength(3); // warn + sanción automática
    const miembro = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    expect((miembro.timeout as Mock).mock.calls[0]![0]).toBe(300_000);
    expect(filas[2]).toMatchObject({
      type: 'timeout', moderatorId: esc.servidor.members.me!.id, outcome: 'success', status: 'applied',
    });
    expect((filas[2] as { metadata: Record<string, unknown> }).metadata.automatica).toBe(true);

    const tercera = await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'tercera' }));
    expect(texto(tercera[0]!)).toContain('expulsión');
    expect((miembro.kick as Mock).mock.calls).toHaveLength(1);
    const kicks = await casos(esc, 'kick');
    expect(kicks[0]).toMatchObject({ moderatorId: esc.servidor.members.me!.id, targetId: 'objetivo', outcome: 'success' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/warn: la escalada rechazada por Discord se registra como fallida sin falsear la advertencia', async () => {
    const esc = await preparar('warn-escalada-fallo', {}, { reincidente: { kickFalla: true } });
    // Dos advertencias para alcanzar el escalón timeout (300 s) con timeout que falla.
    await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('reincidente'), 'string:motivo': 'una' }));
    const miembro = (await (esc.servidor.members.fetch as Mock)('reincidente')) as GuildMember;
    (miembro.timeout as Mock).mockRejectedValueOnce(new Error('Missing Permissions'));
    const segunda = await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('reincidente'), 'string:motivo': 'dos' }));
    expect(texto(segunda[0]!)).toContain('fallida');
    const filas = await casos(esc);
    // dos advertencias (éxito, activas) + sanción automática (fallida)
    expect(filas).toHaveLength(3);
    expect(filas[0]).toMatchObject({ type: 'warn', outcome: 'success', status: 'active' });
    expect(filas[1]).toMatchObject({ type: 'warn', outcome: 'success', status: 'active' });
    expect(filas[2]).toMatchObject({ type: 'timeout', outcome: 'failed', status: 'failed' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/warn: propietario, excluidos y autobloqueo no generan casos', async () => {
    const esc = await preparar('warn-rechazos', { excludedRoles: ['rol-protegido'] }, { dana: { roles: ['rol-protegido'], posicion: 1 } });
    for (const objetivo of ['propietario', 'dana', 'mod']) {
      const respuestas = await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario(objetivo), 'string:motivo': 'x' }));
      expect(texto(respuestas[0]!)).not.toContain('Advertencia registrada');
    }
    expect(await numCasos(esc)).toBe(0);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/warnings: lista solo las del servidor consultado (aislamiento) y refleja limpiezas', async () => {
    const esc = await preparar('warnings');
    await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'a' }));
    await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'b' }));
    const otroGuild = guildDePrueba('warnings-otro');
    const otra = interaccionDe({ ...esc, guild: otroGuild }, { 'user:usuario': usuario('objetivo') });
    const vacia = await ejecutar('warnings', otra);
    const embedVacio = (vacia[0] as { embeds: [{ data: { description: string; fields: { value: string }[] } }] }).embeds[0].data;
    expect(embedVacio.fields[0]!.value).toBe('0'); // activas en el otro servidor

    const propia = await ejecutar('warnings', interaccionDe(esc, { 'user:usuario': usuario('objetivo') }));
    const embed = (propia[0] as { embeds: [{ data: { description: string; fields: { value: string }[] } }] }).embeds[0].data;
    expect(embed.fields[0]!.value).toBe('2');
    expect(embed.description).toContain('#1');

    await ejecutar('clearwarnings', interaccionDe(esc, { 'user:usuario': usuario('objetivo') }));
    const tras = await ejecutar('warnings', interaccionDe(esc, { 'user:usuario': usuario('objetivo') }));
    const embedTras = (tras[0] as { embeds: [{ data: { description: string; fields: { value: string }[] } }] }).embeds[0].data;
    expect(embedTras.fields[0]!.value).toBe('0');
    expect(embedTras.description).toContain('Sin advertencias activas');
    await limpiarServidor(esc.base, esc.guild);
    await limpiarServidor(esc.base, otroGuild);
    await esc.base.database.stop();
  });

  it('/clearwarnings: limpia, marca casos y registra la limpieza con recuento', async () => {
    const esc = await preparar('clear', { escalones: [{ at: 1, action: 'none' }] });
    await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'a' }));
    await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'b' }));
    const respuestas = await ejecutar('clearwarnings', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'apeló' }));
    expect(texto(respuestas[0]!)).toContain('2 advertencia(s)');
    const filas = await casos(esc);
    expect(filas).toHaveLength(3);
    expect(filas[0]).toMatchObject({ status: 'cleared' });
    expect(filas[1]).toMatchObject({ status: 'cleared' });
    expect(filas[2]).toMatchObject({ type: 'clearwarnings', outcome: 'success', status: 'applied', targetId: 'objetivo', moderatorId: 'mod' });
    expect((filas[2] as { metadata: { limpiadas: number } }).metadata.limpiadas).toBe(2);

    const sinAdvertencias = await ejecutar('clearwarnings', interaccionDe(esc, { 'user:usuario': usuario('objetivo') }));
    expect(texto(sinAdvertencias[0]!)).toContain('no tenía advertencias');
    const ultima = (await casos(esc)).at(-1) as { metadata: { limpiadas: number } };
    expect(ultima.metadata.limpiadas).toBe(0);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/purge: borra y registra con canal y cantidad; canales excluidos y fallos no falsean', async () => {
    const esc = await preparar('purge', { excludedChannels: ['canal-vip'] });
    const canal = canalModerable(esc.guild, { borrados: 10 });
    const ok = await ejecutar('purge', interaccionDe(esc, { 'int:cantidad': 50, 'string:motivo': 'flood' }, { canal }));
    expect(texto(ok[0]!)).toContain('10 mensaje(s)');
    expect(canal.bulkDelete.mock.calls[0]![0]).toBe(50);
    const filas = await casos(esc, 'purge');
    expect(filas[0]).toMatchObject({ outcome: 'success', status: 'applied', moderatorId: 'mod' });
    expect((filas[0] as { metadata: { canal: string; solicitados: number } }).metadata).toMatchObject({ canal: `canal-${esc.guild}`, solicitados: 50 });

    const excluido = await ejecutar('purge', interaccionDe(esc, { 'int:cantidad': 10 }, { canal: canalFake('canal-vip', esc.guild) }));
    expect(texto(excluido[0]!)).toContain('excluido');
    expect(await numCasos(esc)).toBe(1);

    const canalFallo = canalModerable(esc.guild, { falla: true, borrados: 0 });
    const fallida = await ejecutar('purge', interaccionDe(esc, { 'int:cantidad': 5 }, { canal: canalFallo }));
    expect(texto(fallida[0]!)).toContain('rechazó la purga');
    expect((await casos(esc, 'purge'))[1]).toMatchObject({ outcome: 'failed' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/slowmode: fija el intervalo, 0 lo desactiva y fallos quedan registrados', async () => {
    const esc = await preparar('slow', { excludedChannels: ['canal-vip'] });
    const canal = canalModerable(esc.guild);
    const ok = await ejecutar('slowmode', interaccionDe(esc, { 'int:segundos': 10 }, { canal }));
    expect(texto(ok[0]!)).toContain('10 s');
    expect(canal.setRateLimitPerUser.mock.calls[0]![0]).toBe(10);
    expect((await casos(esc, 'slowmode'))[0]).toMatchObject({ outcome: 'success' });

    const apagado = await ejecutar('slowmode', interaccionDe(esc, { 'int:segundos': 0 }, { canal }));
    expect(texto(apagado[0]!)).toContain('desactivado');
    expect(canal.setRateLimitPerUser.mock.calls[1]![0]).toBe(0);

    const excluido = await ejecutar('slowmode', interaccionDe(esc, { 'int:segundos': 5 }, { canal: canalFake('canal-vip', esc.guild) }));
    expect(texto(excluido[0]!)).toContain('excluido');

    const canalFallo = canalModerable(esc.guild, { falla: true });
    const fallida = await ejecutar('slowmode', interaccionDe(esc, { 'int:segundos': 3 }, { canal: canalFallo }));
    expect(texto(fallida[0]!)).toContain('rechazó');
    expect((await casos(esc, 'slowmode')).at(-1)).toMatchObject({ outcome: 'failed' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/lock y /unlock: bloquean y restauran @everyone con auditoría de ambos', async () => {
    const esc = await preparar('lock');
    const canal = canalModerable(esc.guild);
    const bloqueo = await ejecutar('lock', interaccionDe(esc, { 'string:motivo': 'raid' }, { canal }));
    expect(texto(bloqueo[0]!)).toContain('bloqueado');
    expect(canal.permissionOverwrites.edit.mock.calls[0]).toEqual([esc.guild, { SendMessages: false }, { reason: 'raid' }]);
    expect((await casos(esc, 'lock'))[0]).toMatchObject({ outcome: 'success', status: 'applied' });

    const apertura = await ejecutar('unlock', interaccionDe(esc, { 'string:motivo': 'fin del raid' }, { canal }));
    expect(texto(apertura[0]!)).toContain('desbloqueado');
    expect(canal.permissionOverwrites.edit.mock.calls[1]).toEqual([esc.guild, { SendMessages: null }, { reason: 'fin del raid' }]);
    expect((await casos(esc, 'unlock'))[0]).toMatchObject({ outcome: 'success' });

    const canalFallo = canalModerable(esc.guild, { falla: true });
    const fallido = await ejecutar('lock', interaccionDe(esc, {}, { canal: canalFallo }));
    expect(texto(fallido[0]!)).toContain('rechazó el bloqueo');
    expect((await casos(esc, 'lock'))[1]).toMatchObject({ outcome: 'failed' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('la numeración de casos es secuencial y única por servidor (aislamiento total)', async () => {
    const esc = await preparar('numeracion', { escalones: [{ at: 1, action: 'none' }] });
    const escB = { ...esc, guild: guildDePrueba('numeracion-b') };
    await configurarServidor(esc.base.reposConfig, escB.guild);
    await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'a' }));
    await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'b' }));
    await ejecutar('warn', interaccionDe(escB, { 'user:usuario': usuario('objetivo'), 'string:motivo': 'c' }));
    const numerosA = (await casos(esc)).map((c) => c['caseNumber']);
    const numerosB = (await casos(escB)).map((c) => c['caseNumber']);
    expect(numerosA).toEqual([1, 2]);
    expect(numerosB).toEqual([1]);
    const contador = await esc.base.database.getClient().ralphCaseCounter.findUnique({ where: { guildId: esc.guild } });
    expect(contador?.lastCase).toBe(2);
    await limpiarServidor(esc.base, esc.guild);
    await limpiarServidor(esc.base, escB.guild);
    await esc.base.database.stop();
  });

  it('advertencias concurrentes: numeración única sin duplicados ni huecos', async () => {
    // Sin escalada: cada /warn concurrente es exactamente un caso numerado.
    const esc = await preparar('concurrencia-warn', { escalones: [{ at: 1, action: 'none' }] });
    const total = 10;
    await Promise.all(
      Array.from({ length: total }, (_, i) =>
        ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': `motivo ${i}` })),
      ),
    );
    const filas = await casos(esc, 'warn');
    expect(filas).toHaveLength(total);
    const numeros = filas.map((c) => c['caseNumber'] as number).sort((a, b) => a - b);
    expect(numeros).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('clearwarnings concurrentes: ninguna advertencia se limpia dos veces', async () => {
    const esc = await preparar('concurrencia-clear');
    for (let i = 0; i < 5; i += 1) {
      await ejecutar('warn', interaccionDe(esc, { 'user:usuario': usuario('objetivo'), 'string:motivo': `m${i}` }));
    }
    const resultados = await Promise.all([
      esc.base.reposCasos.limpiarAdvertencias(esc.guild, 'objetivo', 'mod', 'limpieza A'),
      esc.base.reposCasos.limpiarAdvertencias(esc.guild, 'objetivo', 'mod', 'limpieza B'),
    ]);
    const sumas = resultados.map((r) => r.limpiadas).reduce((a, b) => a + b, 0);
    expect(sumas).toBe(5); // cada advertencia contada una sola vez
    const activas = await esc.base.reposCasos.advertenciasActivas(esc.guild, 'objetivo');
    expect(activas).toHaveLength(0);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('sin canal de registros: la acción se ejecuta y el caso se registra (auditoría best-effort)', async () => {
    const esc = await preparar('sin-canal-auditoria', { logChannelId: 'canal-inexistente' });
    const clienteSinCanal = { channels: { fetch: vi.fn(async () => { throw new Error('Unknown Channel'); }) }, on: vi.fn(), once: vi.fn(), off: vi.fn() };
    const respuestas = await ejecutar('kick', interaccionDe(esc, { 'user:usuario': usuario('objetivo') }, { cliente: clienteSinCanal }));
    expect(texto(respuestas[0]!)).toContain('expulsado'); // la auditoría no rompe la acción
    expect((await casos(esc, 'kick'))[0]).toMatchObject({ outcome: 'success', status: 'applied' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });
});

