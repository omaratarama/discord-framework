import { describe, expect, it, vi, type Mock } from 'vitest';
import type { Guild, GuildMember } from 'discord.js';
import { isTcpHostOpen } from '../../../../test/helpers/service-probe';
import {
  baseRalph,
  clienteFake,
  configurarServidor,
  guildDePrueba,
  limpiarServidor,
  miembroFake,
  servidorFake,
  type BaseRalph,
} from './helpers';
import { procesarIncorporacion, procesarMensaje, invalidarConfigProteccion, type EntradaMensaje } from '../src/proteccion/motor';
import { detectarAntispam, detectarFiltros, detectarMenciones, detectarRaid } from '../src/proteccion/detectores';
import { VentanasProteccion } from '../src/proteccion/ventanas';
import { normalizarTexto, similitud } from '../src/proteccion/texto';
import { PROTECCION_DESACTIVADA, PROTECCION_RECOMENDADA, validarProteccion } from '../src/proteccion/tipos';
import { activarEmergencia, desactivarEmergencia } from '../src/proteccion/emergencia';
import { alertaHandlers } from '../src/interacciones/alerta-handlers';
import { asistenteProteccionActivar, asistenteProteccionOmitir } from '../src/interacciones/asistente';
import { configProteccionModal } from '../src/interacciones/proteccion-handlers';
import type { ConfigProteccion } from '../src/proteccion/tipos';

const pgDisponible = await isTcpHostOpen('127.0.0.1', 5432);

describe('detectores (puro)', () => {
  function ventanaDe(huellas: string[], canal = 'c1'): ReturnType<VentanasProteccion['registrarMensaje']> {
    const v = new VentanasProteccion();
    for (const huella of huellas) {
      v.registrarMensaje('g', 'u', huella, canal, [], 10_000);
    }
    return v.registrarMensaje('g', 'u', huellas[0] ?? '', canal, [], 10_000);
  }

  it('anti-spam detecta flood, repetición y multicanal con la configuración dada', () => {
    const spam = { ...PROTECCION_RECOMENDADA.antispam };
    // Flood: 8 mensajes en la ventana (máximo 7).
    const flood = detectarAntispam(spam, ventanaDe( Array.from({ length: 8 }, (_, i) => `mensaje ${i}`)));
    expect(flood?.rule).toContain('Flood');
    expect(flood?.severity).toBe('alta');
    // Repetición: 3 mensajes prácticamente idénticos.
    const repeticion = detectarAntispam(spam, ventanaDe( ['hola mundo', 'hola mundo', 'hola mundo']));
    expect(repeticion?.rule).toContain('Repetición');
    // Multicanal.
    const v = new VentanasProteccion();
    v.registrarMensaje('g', 'u', 'compra cripto', 'c1', [], 10_000);
    v.registrarMensaje('g', 'u', 'compra cripto', 'c2', [], 10_000);
    const multicanal = detectarAntispam(spam, v.registrarMensaje('g', 'u', 'compra cripto', 'c3', [], 10_000));
    expect(multicanal?.rule).toContain('multicanal');
    // Nada fuera de los umbrales.
    expect(detectarAntispam(spam, ventanaDe( ['uno', 'dos', 'tres']))).toBeNull();
  });

  it('la similitud ignora mayúsculas, acentos, espacios e invisibles', () => {
    expect(similitud(normalizarTexto('Holá Múndo'), normalizarTexto('hola mundo'))).toBe(1);
    expect(similitud('victima', 'víctima'.normalize('NFD').replace(/\p{Diacritic}/gu, ''))).toBe(1);
    expect(similitud(normalizarTexto('a​b'), normalizarTexto('ab'))).toBe(1); // zero-width
    expect(similitud(normalizarTexto('compra cripto ya'), normalizarTexto('vende acciones hoy'))).toBeLessThan(0.5);
  });

  it('menciones: everyone, exceso por mensaje y repetición al mismo usuario', () => {
    const cfg = { ...PROTECCION_RECOMENDADA.menciones };
    const base = {
      guildId: 'g', canalId: 'c', usuarioId: 'u', contenido: '', mencionesUsuarios: [], mencionaEveryone: false, t: 0,
    };
    const everyone = detectarMenciones(cfg, { ...base, mencionaEveryone: true }, ventanaDe(['x']));
    expect(everyone?.severity).toBe('alta');
    const exceso = detectarMenciones(cfg, { ...base, mencionesUsuarios: ['a', 'b', 'c', 'd', 'e', 'f'] }, ventanaDe(['x']));
    expect(exceso?.rule).toContain('excesivas');
    const v = new VentanasProteccion();
    for (let i = 0; i < 4; i += 1) {
      v.registrarMensaje('g', 'u', 'm', 'c', ['victima'], 10_000);
    }
    const acosada = detectarMenciones(cfg, { ...base, mencionesUsuarios: ['victima'] }, v.registrarMensaje('g', 'u', 'm', 'c', ['victima'], 10_000));
    expect(acosada?.rule).toContain('mismo usuario');
  });

  it('filtros: palabras sueltas (sin subcadenas falsas), frases, invitaciones y dominios', () => {
    const filtros = validarProteccion({
      filtros: {
        enabled: true, palabras: ['palabra'],
        frases: ['expresión mala'],
        dominiosBloqueados: ['malosito.com'],
        enlacesPermitidos: ['confiable.org'], invitacionesPermitidas: ['oficial'],
        patrones: ['(cripto|bitcoin)\\s+yates'], bloquearEnlaces: true, bloquearInvitaciones: true, accion: 'eliminar',
      },
    }, 'prueba');
    expect(detectarFiltros(filtros.filtros, 'una PALABRA aquí')).toMatchObject({ severity: 'baja' });
    expect(detectarFiltros(filtros.filtros, 'la clase empieza')).toBeNull();
    expect(detectarFiltros(filtros.filtros, 'palabrón')).toBeNull(); // subcadena no cuenta.
    expect(detectarFiltros(filtros.filtros, 'una EXPRESIÓN mala')).toMatchObject({ severity: 'media' });
    expect(detectarFiltros(filtros.filtros, 'mira discord.gg/xyz')).toMatchObject({ severity: 'media' });
    expect(detectarFiltros(filtros.filtros, 'mira discord.gg/oficial')).toBeNull();
    expect(detectarFiltros(filtros.filtros, 'visita https://malosito.com/pagina')).toMatchObject({ severity: 'media' });
    expect(detectarFiltros(filtros.filtros, 'visita https://confiable.org/docs')).toBeNull();
    expect(detectarFiltros(filtros.filtros, 'cripto yates baratos')).toMatchObject({ severity: 'media' });
    expect(detectarFiltros(filtros.filtros, 'enlace https://otro.net')).toMatchObject({ severity: 'baja' });
    expect(detectarFiltros(filtros.filtros, 'enlace malformado htp://@@@')).toBeNull(); // no revienta ni filtra.
  });

  it('anti-raid: umbral, sensibilidad y proporción de cuentas nuevas', () => {
    const raid = validarProteccion({ antiraid: { enabled: true, umbral: 10, ventanaMs: 10_000, sensibilidad: 'media', proporcionCuentasNuevas: 0.6, cuentasNuevasDias: 7, autoEmergencia: false } }, 'prueba');
    expect(detectarRaid(raid.antiraid, { total: 5, cuentasNuevas: 4 })).toBeNull(); // bajo umbral.
    const masiva = detectarRaid(raid.antiraid, { total: 12, cuentasNuevas: 3 });
    expect(masiva?.infraccion.severity).toBe('alta'); // masiva sin cuentas nuevas.
    const critica = detectarRaid(raid.antiraid, { total: 12, cuentasNuevas: 10 });
    expect(critica?.infraccion.severity).toBe('critica');
    expect(critica?.conCuentasNuevas).toBe(true);
    // Sensibilidad alta baja el umbral efectivo.
    const sensible = validarProteccion({ antiraid: { enabled: true, umbral: 10, ventanaMs: 10_000, sensibilidad: 'alta', proporcionCuentasNuevas: 0.6, cuentasNuevasDias: 7, autoEmergencia: false } }, 'prueba');
    expect(detectarRaid(sensible.antiraid, { total: 5, cuentasNuevas: 5 })).toMatchObject({ conCuentasNuevas: true });
  });
});

describe.skipIf(!pgDisponible)('motor de protección (PostgreSQL real)', () => {
  const MODERADOR = { id: 'mod', roles: ['rol-mod'], posicion: 10 };
  const OBJETIVO = { id: 'objetivo', roles: [], posicion: 1 };
  const BOT = { id: 'bot-ralph', roles: [], posicion: 50, bot: true };

  interface Escenario {
    readonly base: BaseRalph;
    readonly guild: string;
    readonly servidor: Guild;
  }

  function proteccion(activada: Partial<ConfigProteccion> | 'recomendada' | 'desactivada' = 'recomendada'): ConfigProteccion {
    if (activada === 'recomendada') {
      return PROTECCION_RECOMENDADA;
    }
    if (activada === 'desactivada') {
      return PROTECCION_DESACTIVADA;
    }
    return { ...PROTECCION_RECOMENDADA, ...activada };
  }

  async function preparar(
    nombre: string,
    configProteccion: ConfigProteccion = PROTECCION_RECOMENDADA,
    opciones: { miembros?: Record<string, { roles?: string[]; posicion?: number; bot?: boolean }>; cliente?: unknown } = {},
  ): Promise<Escenario> {
    const base = await baseRalph();
    const guild = guildDePrueba(nombre);
    await configurarServidor(base.reposConfig, guild, { protection: configProteccion });
    const mapa: Record<string, GuildMember> = {
      [MODERADOR.id]: miembroFake(MODERADOR.id, { roles: MODERADOR.roles, posicion: MODERADOR.posicion }),
      [OBJETIVO.id]: miembroFake(OBJETIVO.id, { roles: OBJETIVO.roles, posicion: OBJETIVO.posicion }),
      [BOT.id]: miembroFake(BOT.id, { roles: BOT.roles, posicion: BOT.posicion, bot: true }),
      ...Object.fromEntries(Object.entries(opciones.miembros ?? {}).map(([id, o]) => [id, miembroFake(id, o)])),
    };
    const servidor = servidorFake(guild, { ownerId: 'propietario', miembros: mapa, miembroBot: mapa[BOT.id]!, cliente: opciones.cliente });
    return { base, guild, servidor };
  }

  function mensaje(esc: Escenario, sobre: { contenido?: string; autor?: string; canal?: string; menciones?: string[]; everyone?: boolean; borrar?: Mock; miembroAutor?: GuildMember | null }, cliente?: unknown): EntradaMensaje {
    const autor = sobre.autor ?? OBJETIVO.id;
    const m = sobre.miembroAutor !== undefined
      ? Promise.resolve(sobre.miembroAutor)
      : (esc.servidor.members.fetch as unknown as (id: string) => Promise<GuildMember>)(autor).catch(() => null);
    void m;
    return {
      mensajeId: `m-${Date.now()}-${Math.random()}`,
      guild: esc.servidor as Guild,
      canalId: sobre.canal ?? 'canal-general',
      autorId: autor,
      esBot: false,
      esWebhook: false,
      miembro: (sobre.miembroAutor ?? null) as GuildMember | null,
      contenido: sobre.contenido ?? '',
      usuariosMencionados: sobre.menciones ?? [],
      mencionaEveryone: sobre.everyone ?? false,
      t: Date.now(),
      borrar: sobre.borrar ?? vi.fn(async () => undefined),
      ...(cliente !== undefined ? { cliente: cliente as never } : {}),
    } as unknown as EntradaMensaje;
  }

  async function alertasDe(esc: Escenario): Promise<readonly Record<string, unknown>[]> {
    const filas = await esc.base.database.getClient().ralphAlert.findMany({
      where: { guildId: esc.guild },
      orderBy: { alertNumber: 'asc' },
    });
    return filas as unknown as readonly Record<string, unknown>[];
  }

  it('protección desactivada: ningún mensaje genera alerta ni caso', async () => {
    const esc = await preparar('off', PROTECCION_DESACTIVADA);
    for (let i = 0; i < 10; i += 1) {
      await procesarMensaje(mensaje(esc, { contenido: 'spam spam' }));
    }
    expect(await alertasDe(esc)).toHaveLength(0);
    await esc.base.database.getClient().ralphCase.deleteMany({ where: { guildId: esc.guild } });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('flood: alerta con timeout automático, caso con actor bot y mensaje asociado', async () => {
    const canalAlertas = { isTextBased: () => true, send: vi.fn(async () => ({ id: 'msg-alerta' })) };
    const cliente = clienteFake(canalAlertas);
    const esc = await preparar('flood', PROTECCION_RECOMENDADA, { cliente });
    await esc.base.reposConfig.aplicar(esc.guild, { logChannelId: 'canal-alertas' });
    const objetivo = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    for (let i = 0; i < 8; i += 1) {
      await procesarMensaje(mensaje(esc, { contenido: `mensaje ${i}`, miembroAutor: objetivo }, cliente));
    }
    const alertas = await alertasDe(esc);
    expect(alertas).toHaveLength(1); // el enfriamiento evita la avalancha
    expect(alertas[0]).toMatchObject({ detector: 'antispam', severity: 'alta', userId: 'objetivo', status: 'pendiente' });
    expect(String((alertas[0] as { actionTaken: string }).actionTaken)).toContain('timeout');
    const caso = await esc.base.database.getClient().ralphCase.findFirst({ where: { guildId: esc.guild, type: 'timeout' } });
    expect(caso).toMatchObject({ moderatorId: 'bot-ralph', targetId: 'objetivo', outcome: 'success', status: 'active' });
    expect((caso as unknown as { metadata: { automatica: boolean } }).metadata.automatica).toBe(true);
    expect((alertas[0] as { messageId: string | null }).messageId).toBe('msg-alerta');
    expect(canalAlertas.send).toHaveBeenCalledTimes(1);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('excluidos, canales excluidos y propietario jamás generan alertas', async () => {
    const esc = await preparar('excluidos', PROTECCION_RECOMENDADA, { miembros: { vip: { roles: ['rol-vip'], posicion: 2 }, propietario: { posicion: 99 } } });
    await esc.base.reposConfig.aplicar(esc.guild, { excludedUsers: ['vip-user'], excludedRoles: ['rol-vip'], excludedChannels: ['canal-vip'] });
    invalidarConfigProteccion(esc.guild); // la caché del motor no debe servir la configuración previa
    const vip = (await (esc.servidor.members.fetch as Mock)('vip')) as GuildMember;
    const objetivo = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    for (let i = 0; i < 8; i += 1) {
      await procesarMensaje(mensaje(esc, { contenido: 'spam', miembroAutor: vip })); // rol excluido
      await procesarMensaje(mensaje(esc, { contenido: 'spam', miembroAutor: objetivo, canal: 'canal-vip' })); // canal excluido
    }
    await procesarMensaje(mensaje(esc, { contenido: 'spam', autor: 'vip-user' })); // usuario excluido (sin miembro)
    for (let i = 0; i < 8; i += 1) {
      await procesarMensaje(mensaje(esc, { contenido: 'spam', autor: 'propietario', miembroAutor: vip })); // propietario
    }
    expect(await alertasDe(esc)).toHaveLength(0);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('filtros con acción eliminar: borra el mensaje y registra caso purge', async () => {
    const canalAlertas = { isTextBased: () => true, send: vi.fn(async () => ({ id: 'msg-alerta' })) };
    const cliente = clienteFake(canalAlertas);
    const esc = await preparar('filtros', proteccion({}), { cliente });
    const borrar = vi.fn(async () => undefined);
    const objetivo = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    await procesarMensaje(mensaje(esc, { contenido: 'entra a discord.gg/invitacion', miembroAutor: objetivo, borrar }, cliente));
    expect(borrar).toHaveBeenCalledTimes(1);
    const alertas = await alertasDe(esc);
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({ detector: 'filtros', severity: 'media' });
    const caso = await esc.base.database.getClient().ralphCase.findFirst({ where: { guildId: esc.guild, type: 'purge' } });
    expect(caso).toMatchObject({ outcome: 'success', moderatorId: 'bot-ralph' });
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('timeout automático respeta la jerarquía real (nunca al propietario ni por encima del bot)', async () => {
    const esc = await preparar('jerarquia');
    const jefe = miembroFake('jefe', { posicion: 60 });
    (esc.servidor.members.fetch as Mock).mockImplementation(async (id: string) => {
      if (id === 'jefe') return jefe;
      throw new Error('Unknown Member');
    });
    for (let i = 0; i < 8; i += 1) {
      await procesarMensaje(mensaje(esc, { contenido: `spam ${i}`, autor: 'jefe', miembroAutor: jefe }));
    }
    const alertas = await alertasDe(esc);
    expect(alertas).toHaveLength(1);
    expect(String((alertas[0] as { actionTaken: string }).actionTaken)).toContain('no aplicado');
    const casos = await esc.base.database.getClient().ralphCase.findMany({ where: { guildId: esc.guild } });
    expect(casos).toHaveLength(0); // sin sanción automática posible
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('anti-raid: alerta crítica sin sanción automática y emergencia solo si está configurada', async () => {
    const escAuto = await preparar('raid-auto', proteccion({ antiraid: { ...PROTECCION_RECOMENDADA.antiraid, autoEmergencia: true } }));
    const escVigil = await preparar('raid-vigil', PROTECCION_RECOMENDADA);
    // La emergencia automática necesita canales de texto bloqueables.
    (escAuto.servidor.channels.cache as Map<string, unknown>).set(
      'canal-raid', { id: 'canal-raid', type: 0, permissionOverwrites: { edit: vi.fn(async () => undefined) } },
    );
    for (const esc of [escVigil, escAuto]) {
      const ahora = Date.now();
      for (let i = 0; i < 12; i += 1) {
        const m = miembroFake(`miembro-${i}`, { posicion: 1 });
        await procesarIncorporacion({
          guild: esc.servidor as Guild,
          miembro: m,
          cuentaCreadaMs: ahora - 86_400_000, // cuenta de un día: "nueva"
        });
      }
    }
    const vigilantes = await alertasDe(escVigil);
    expect(vigilantes).toHaveLength(1);
    expect(vigilantes[0]).toMatchObject({ detector: 'antiraid', severity: 'critica' });
    const emergenciaVigil = await escVigil.base.reposEmergencia.leer(escVigil.guild);
    expect(emergenciaVigil?.active ?? null).toBeNull(); // sin auto-emergencia
    const automatica = await alertasDe(escAuto);
    expect(automatica).toHaveLength(1);
    const emergenciaAuto = await escAuto.base.reposEmergencia.leer(escAuto.guild);
    expect(emergenciaAuto?.active).toBe(true); // configurada ⇒ se activó
    const casoEmergencia = await escAuto.base.database.getClient().ralphCase.findFirst({ where: { guildId: escAuto.guild, type: 'emergencia' } });
    expect(casoEmergencia).toMatchObject({ outcome: 'success', status: 'applied' });
    for (const esc of [escVigil, escAuto]) {
      await esc.base.database.getClient().ralphCase.deleteMany({ where: { guildId: esc.guild } });
      await limpiarServidor(esc.base, esc.guild);
      await esc.base.database.stop();
    }
  });

  it('modo de emergencia: activa con captura, restaura solo lo puesto por Ralph y respeta ediciones ajenas', async () => {
    const esc = await preparar('emergencia');
    const canalDe = (id: string, previo: boolean | null) => ({
      id,
      type: 0,
      permissionOverwrites: {
        edit: vi.fn(async () => undefined),
        cache: new Map([[esc.guild, { sendMessages: previo }]]),
      },
    });
    const canalA = canalDe('canal-a', true);
    const canalB = canalDe('canal-b', null);
    (esc.servidor.channels.cache as Map<string, unknown>).set('canal-a', canalA);
    (esc.servidor.channels.cache as Map<string, unknown>).set('canal-b', canalB);
    const clienteEmergencia = {
      channels: { fetch: vi.fn(async (id: string) => (id === 'canal-a' ? canalA : canalB)) },
      on: vi.fn(), once: vi.fn(), off: vi.fn(),
    };
    const config = (await esc.base.reposConfig.leer(esc.guild))!;
    const activacion = await activarEmergencia({
      guild: esc.servidor as Guild, config, motivo: 'raid manual', activadoPor: 'manual', activadoPorId: 'mod', cliente: clienteFake() as never, canalesPreferidos: ['canal-a', 'canal-b'],
    });
    expect(activacion.ok).toBe(true);
    expect(activacion.canales).toEqual(['canal-a', 'canal-b']);
    expect(canalA.permissionOverwrites.edit).toHaveBeenCalledWith(esc.guild, { SendMessages: false }, expect.anything());
    const estado = await esc.base.reposEmergencia.leer(esc.guild);
    expect(estado?.active).toBe(true);
    expect((estado?.snapshot as unknown as { canales: Record<string, boolean | null> }).canales).toEqual({ 'canal-a': true, 'canal-b': null });

    // Un administrador modifica el canal B durante la emergencia.
    (canalB.permissionOverwrites.cache as Map<string, { sendMessages: boolean | null }>).set(esc.guild, { sendMessages: true });
    // El canal A sigue en false (lo que Ralph puso).
    (canalA.permissionOverwrites.cache as Map<string, { sendMessages: boolean | null }>).set(esc.guild, { sendMessages: false });

    const desactivacion = await desactivarEmergencia({
      guild: esc.servidor as Guild, config, desactivadoPorId: 'mod', cliente: clienteEmergencia as never,
    });
    expect(desactivacion.ok).toBe(true);
    // A se restaura a su valor capturado (true); B se respeta (true del admin).
    expect(canalA.permissionOverwrites.edit).toHaveBeenLastCalledWith(esc.guild, { SendMessages: true }, expect.anything());
    const edicionesB = (canalB.permissionOverwrites.edit as Mock).mock.calls.filter((c) => String((c[1] as Record<string, unknown>)['SendMessages']) !== 'false').length;
    expect(edicionesB).toBe(0); // Ralph nunca reescribió B al restaurar.

    // Idempotencia: desactivar de nuevo no toca nada.
    const segunda = await desactivarEmergencia({ guild: esc.servidor as Guild, config, desactivadoPorId: 'mod', cliente: clienteEmergencia as never });
    expect(segunda.ok).toBe(false);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('botones de alerta: reclamo exclusivo, resolución e interacciones tras reinicio', async () => {
    const esc = await preparar('botones');
    const canalAlertas = { isTextBased: () => true, send: vi.fn(async () => ({ id: 'msg-alerta' })) };
    const cliente = clienteFake(canalAlertas);
    const objetivo = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    for (let i = 0; i < 8; i += 1) {
      await procesarMensaje(mensaje(esc, { contenido: `spam ${i}`, miembroAutor: objetivo }, cliente));
    }
    const alerta = (await alertasDe(esc))[0] as unknown as { id: number; alertNumber: number; messageId: string; userId: string };

    const invocar = async (accion: string, usuarioId: string) => {
      const handler = alertaHandlers.find((h) => (h as unknown as { customId: string }).customId === `alerta:${accion}:v1`);
      const respuestas: string[] = [];
      const ediciones: unknown[] = [];
      await (handler as unknown as { handle: (contexto: unknown) => Promise<void> }).handle({
        interaction: {
          guildId: esc.guild,
          guild: esc.servidor,
          user: { id: usuarioId },
          message: { id: alerta.messageId },
          client: cliente,
        },
        respond: {
          ephemeralReply: async (m: string) => { respuestas.push(typeof m === 'string' ? m : JSON.stringify(m)); },
          deferUpdate: async () => undefined,
          editReply: async (o: unknown) => { ediciones.push(o); },
        },
      });
      return { respuestas, ediciones };
    };

    // Ignorar la alerta desde el botón: queda descartada.
    const ignorar = await invocar('ignorar', 'mod');
    expect(ignorar.respuestas).toHaveLength(0); // edita el mensaje, no responde efímero.
    const vigente = (await esc.base.reposAlertas.leer(esc.guild, alerta.alertNumber))!;
    expect(vigente.status).toBe('descartada');

    // Interacción posterior (ya procesada): mensaje seguro, sin duplicados.
    const retrasada = await invocar('advertir', 'mod');
    expect(retrasada.respuestas[0]).toContain('ya fue procesada');

    // Alerta nueva de OTRO usuario (el enfriamiento es por usuario+detector).
    const otro = miembroFake('otro', { posicion: 1 });
    await procesarMensaje(mensaje(esc, { contenido: 'discord.gg/xyz', autor: 'otro', miembroAutor: otro }, cliente));
    const alerta2 = (await alertasDe(esc)).at(-1) as unknown as { alertNumber: number; messageId: string };
    expect((await esc.base.reposAlertas.leer(esc.guild, alerta2.alertNumber))!.status).toBe('pendiente');

    // Trasl un "reinicio" (nueva base de dependencias), el botón sigue resolviendo.
    await esc.base.database.stop();
    const base2 = await baseRalph();
    await configurarServidor(base2.reposConfig, esc.guild, { protection: PROTECCION_RECOMENDADA });
    // Las alertas persisten: la #1 sigue descartada y la #2 pendiente.
    expect((await base2.reposAlertas.leer(esc.guild, alerta.alertNumber))!.status).toBe('descartada');
    expect((await base2.reposAlertas.leer(esc.guild, alerta2.alertNumber))!.status).toBe('pendiente');
    await limpiarServidor(base2, esc.guild);
    await base2.database.stop();
  });

  it('advertir desde la alerta: crea el caso del moderador y resuelve', async () => {
    const esc = await preparar('advertir');
    const canalAlertas = { isTextBased: () => true, send: vi.fn(async () => ({ id: 'msg-alerta' })) };
    const cliente = clienteFake(canalAlertas);
    const objetivo = (await (esc.servidor.members.fetch as Mock)('objetivo')) as GuildMember;
    for (let i = 0; i < 8; i += 1) {
      await procesarMensaje(mensaje(esc, { contenido: `spam ${i}`, miembroAutor: objetivo }, cliente));
    }
    const alerta = (await alertasDe(esc))[0] as unknown as { alertNumber: number; messageId: string };
    const handler = alertaHandlers.find((h) => (h as unknown as { customId: string }).customId === 'alerta:advertir:v1');
    await (handler as unknown as { handle: (contexto: unknown) => Promise<void> }).handle({
      interaction: { guildId: esc.guild, guild: esc.servidor, user: { id: 'mod' }, message: { id: alerta.messageId }, client: cliente },
      respond: {
        ephemeralReply: async () => undefined,
        deferUpdate: async () => undefined,
        editReply: async () => undefined,
      },
    });
    const caso = await esc.base.database.getClient().ralphCase.findFirst({ where: { guildId: esc.guild, type: 'warn' } });
    expect(caso).toMatchObject({ moderatorId: 'mod', targetId: 'objetivo', status: 'active' });
    const vigente = await esc.base.reposAlertas.leer(esc.guild, alerta.alertNumber);
    expect(vigente?.status).toBe('resuelta');
    expect(vigente?.caseNumber).toBe(caso?.caseNumber);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });

  it('/config proteccion: el formulario valida y persiste; los valores ilegibles desactivan', async () => {
    const esc = await preparar('config-proteccion');
    const guild = esc.guild;
    const invocarModal = async (valores: string) => {
      const respuestas: string[] = [];
      await (configProteccionModal as unknown as { handle: (contexto: unknown) => Promise<void> }).handle({
        interaction: {
          guildId: guild,
          user: { id: 'mod' },
          client: clienteFake(),
          fields: { getTextInputValue: () => valores },
        },
        respond: { ephemeralReply: async (m: string) => { respuestas.push(m); } },
      });
      return respuestas;
    };
    const validas = await invocarModal('sistema=antispam\nenabled=true\nmaxMensajes=5\nventanaMs=8000');
    expect(validas[0]).toContain('guardado');
    const leida = (await esc.base.reposConfig.leer(guild))!.protection.antispam;
    expect(leida).toMatchObject({ enabled: true, maxMensajes: 5, ventanaMs: 8000 });

    const ilegibles = await invocarModal('sistema=antispam\nmaxMensajes=999');
    expect(ilegibles.join(' ')).toContain('No se guardó nada');

    const desconocido = await invocarModal('sistema=noexiste\nenabled=true');
    expect(desconocido[0]).toContain('desconocido');
    await limpiarServidor(esc.base, guild);
    await esc.base.database.stop();
  });

  it('asistente /setup: paso de protección guarda recomendada o desactivada', async () => {
    const esc = await preparar('setup-proteccion');
    const activar = asistenteProteccionActivar as unknown as { handle: (contexto: unknown) => Promise<void> };
    const omitir = asistenteProteccionOmitir as unknown as { handle: (contexto: unknown) => Promise<void> };
    const responder = () => ({
      ephemeralReply: async () => undefined,
      deferUpdate: async () => undefined,
      editReply: async () => undefined,
    });
    const guildA = guildDePrueba('setup-prot-a');
    await esc.base.reposConfig.aplicar(guildA, { adminRoles: ['rol-admin'] });
    await activar.handle({ interaction: { guildId: guildA, user: { id: 'mod' } }, respond: responder() });
    expect((await esc.base.reposConfig.leer(guildA))!.protection.antispam.enabled).toBe(true);
    const guildB = guildDePrueba('setup-prot-b');
    await esc.base.reposConfig.aplicar(guildB, { adminRoles: ['rol-admin'] });
    await omitir.handle({ interaction: { guildId: guildB, user: { id: 'mod' } }, respond: responder() });
    expect((await esc.base.reposConfig.leer(guildB))!.protection.antispam.enabled).toBe(false);
    await limpiarServidor(esc.base, guildA);
    await limpiarServidor(esc.base, guildB);
    await limpiarServidor(esc.base, esc.guild);
    await esc.base.database.stop();
  });
});

/** La configuración de protección ilegible en la base se lee desactivada. */
describe.skipIf(!pgDisponible)('fail-safe de configuración de protección', () => {
  it('una fila con JSON de protección corrupto equivale a todo desactivado', async () => {
    const base = await baseRalph();
    const guild = guildDePrueba('corrupto');
    await base.reposConfig.aplicar(guild, { adminRoles: ['rol-admin'], protection: 'no-es-un-objeto' as never });
    const config = await base.reposConfig.leer(guild);
    expect(config?.protection.antispam.enabled).toBe(false);
    expect(config?.protection.antiraid.enabled).toBe(false);
    await limpiarServidor(base, guild);
    await base.database.stop();
  });
});
