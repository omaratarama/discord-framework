import type { Client, Guild, GuildMember } from 'discord.js';
import { errorMessage } from '@framework/shared';
import { canalExcluido, esPropietario } from '../autoridad';
import { enviarRegistro } from '../auditoria';
import { dependencias } from '../dependencias';
import { duracionLegible } from '../duracion';
import { aislar } from '../moderacion/acciones';
import type { RalphAlert } from '../generated/prisma';
import type { ConfigRalph, EstadoCaso, TipoCaso } from '../tipos';
import {
  detectarAntispam,
  detectarFiltros,
  detectarMenciones,
  detectarRaid,
  type Infraccion,
  type MensajeAnalizable,
} from './detectores';
import { embedAlerta, filasAccionesAlerta } from './alertas';
import { cerrarAlertaConCaso } from './casos-emergencia';
import { huellaDe } from './texto';
import type { ConfigAntispam, ConfigFiltros, ConfigMenciones } from './tipos';
import { activarEmergencia } from './emergencia';

/** Mensaje visto por el motor (el listener real lo prepara desde Message). */
export interface EntradaMensaje {
  readonly mensajeId: string;
  readonly guild: Guild;
  readonly canalId: string;
  readonly autorId: string;
  readonly esBot: boolean;
  readonly esWebhook: boolean;
  readonly miembro: GuildMember | null;
  readonly contenido: string;
  readonly usuariosMencionados: readonly string[];
  readonly mencionaEveryone: boolean;
  readonly t: number;
  readonly borrar: () => Promise<void>;
}

/** Incorporación vista por el motor anti-raid. */
export interface EntradaIncorporacion {
  readonly guild: Guild;
  readonly miembro: GuildMember;
  readonly cuentaCreadaMs: number;
}

/** Antememoria de configuración por servidor (10 s), como el proveedor. */
const TTL_CONFIG = 10_000;
const cacheConfig = new Map<string, { readonly config: ConfigRalph; readonly momento: number }>();

/** Invalida la configuración en caché tras un cambio desde /config o /setup. */
export function invalidarConfigProteccion(guildId: string): void {
  cacheConfig.delete(guildId);
}

/** Procesa un mensaje: detección, alerta, sanción automática y auditoría. */
export async function procesarMensaje(entrada: EntradaMensaje): Promise<void> {
  try {
    await procesarMensajeInterno(entrada);
  } catch (error) {
    dependencias().logger.warn(
      `Protección: no se pudo procesar el mensaje '${entrada.mensajeId}' de '${entrada.autorId}': ${errorMessage(error)}`,
    );
  }
}

/** Procesa una incorporación: anti-raid y control de emergencia. */
export async function procesarIncorporacion(entrada: EntradaIncorporacion): Promise<void> {
  try {
    await procesarIncorporacionInterna(entrada);
  } catch (error) {
    dependencias().logger.warn(
      `Protección: no se pudo procesar la incorporación de '${entrada.miembro.id}': ${errorMessage(error)}`,
    );
  }
}

async function procesarMensajeInterno(entrada: EntradaMensaje): Promise<void> {
  if (entrada.esBot || entrada.esWebhook) {
    return; // Ralph nunca actúa sobre bots ni webhooks.
  }
  const config = await configVigente(entrada.guild.id);
  if (config === null || !config.setupComplete) {
    return; // Servidor sin configurar: la protección no está activa.
  }
  const protection = config.protection;
  if (!protection.antispam.enabled && !protection.menciones.enabled && !protection.filtros.enabled) {
    return; // Ruta rápida: nada activo, cero consultas adicionales.
  }
  // Excepciones y protecciones globales de la Fase 1.
  if (config.excludedUsers.includes(entrada.autorId)) {
    return;
  }
  if (entrada.miembro !== null && [...entrada.miembro.roles.cache.keys()].some((r) => config.excludedRoles.includes(r))) {
    return;
  }
  if (canalExcluido(config, entrada.canalId)) {
    return;
  }
  if (esPropietario({ ownerId: entrada.guild.ownerId }, entrada.autorId)) {
    return; // El propietario nunca es sancionado por los sistemas automáticos.
  }

  const huella = huellaDe(entrada.contenido);
  const ventana = dependencias().ventanas.registrarMensaje(
    entrada.guild.id,
    entrada.autorId,
    huella,
    entrada.canalId,
    entrada.usuariosMencionados,
    protection.antispam.ventanaMs,
  );
  const mensaje: MensajeAnalizable = {
    guildId: entrada.guild.id,
    canalId: entrada.canalId,
    usuarioId: entrada.autorId,
    contenido: entrada.contenido,
    mencionesUsuarios: entrada.usuariosMencionados,
    mencionaEveryone: entrada.mencionaEveryone,
    t: entrada.t,
  };
  const infraccion =
    detectarAntispam(protection.antispam, ventana) ??
    detectarMenciones(protection.menciones, mensaje, ventana) ??
    detectarFiltros(protection.filtros, entrada.contenido);
  if (infraccion === null) {
    return;
  }
  const deps = dependencias();
  // Enfriamiento por usuario+detector: durante un flood no se generan ni
  // alertas ni sanciones automáticas repetidas.
  if (deps.ventanas.alertaReciente(entrada.guild.id, entrada.autorId, infraccion.detector, protection.enfriamientoAlertasMs)) {
    return;
  }
  deps.ventanas.marcarAlerta(entrada.guild.id, entrada.autorId, infraccion.detector);

  const alerta = await deps.reposAlertas.registrar({
    guildId: entrada.guild.id,
    detector: infraccion.detector,
    userId: entrada.autorId,
    channelId: entrada.canalId,
    messageId: entrada.mensajeId,
    severity: infraccion.severity,
    rule: infraccion.rule,
    evidence: infraccion.evidence,
  });
  const resultado = await aplicarAccionAutomatica(entrada, config, infraccion, alerta.alertNumber);
  await cerrarAlertaConCaso(alerta, resultado.texto, resultado.caso);

  // Publicación interactiva en el canal de registros de moderación.
  await publicarAlerta(entrada.guild.client, config.logChannelId, alerta, resultado.texto);
}

async function procesarIncorporacionInterna(entrada: EntradaIncorporacion): Promise<void> {
  const guild = entrada.guild;
  const config = await configVigente(guild.id);
  if (config === null || !config.setupComplete) {
    return;
  }
  const protection = config.protection;
  const dias = protection.antiraid.cuentasNuevasDias * 86_400_000;
  const esCuentaNueva = Date.now() - entrada.cuentaCreadaMs <= dias;

  // Control de incorporaciones durante emergencia (medida opt-in explícita).
  const emergencia = await dependencias().reposEmergencia.leer(guild.id);
  if (emergencia !== null && emergencia.active && protection.emergencia.expulsarNuevas) {
    await expulsarPorEmergencia(entrada, config);
    // La expulsión no interrumpe la observación de raid del resto del grupo.
  }

  if (!protection.antiraid.enabled) {
    return;
  }
  const stats = dependencias().ventanas.registrarIncorporacion(guild.id, esCuentaNueva, protection.antiraid.ventanaMs);
  const deteccion = detectarRaid(protection.antiraid, stats);
  if (deteccion === null) {
    return;
  }
  const deps = dependencias();
  // Enfriamiento por servidor para raid: un evento no dispara avalanchas.
  if (deps.ventanas.alertaReciente(guild.id, 'raid', 'antiraid', protection.enfriamientoAlertasMs)) {
    return;
  }
  deps.ventanas.marcarAlerta(guild.id, 'raid', 'antiraid');

  const alerta = await deps.reposAlertas.registrar({
    guildId: guild.id,
    detector: 'antiraid',
    userId: entrada.miembro.id,
    severity: deteccion.infraccion.severity,
    rule: deteccion.infraccion.rule,
    evidence: deteccion.infraccion.evidence,
    actionTaken: 'vigilancia (sin sanción automática: los raids nunca se banean en masa)',
  });
  await publicarAlerta(guild.client, config.logChannelId, alerta, 'vigilancia (sin sanción automática)');

  // Emergencia automática SOLO si el administrador la configuró expresamente.
  if (deteccion.conCuentasNuevas && protection.antiraid.autoEmergencia) {
    const activo = await activarEmergencia({
      guild,
      config,
      motivo: `Raid detectado por Ralph: ${deteccion.infraccion.rule}`,
      activadoPor: 'automatica',
      activadoPorId: guild.members.me?.id ?? 'ralph',
      cliente: guild.client,
    });
    void activo;
    void alerta;
  }
}

/** Expulsa a la incorporación durante emergencia (medida severa, opt-in). */
async function expulsarPorEmergencia(entrada: EntradaIncorporacion, config: ConfigRalph): Promise<void> {
  const deps = dependencias();
  const miembro = entrada.miembro;
  // Jerarquía real: Ralph solo actúa si puede (y nunca sobre el propietario).
  if (esPropietario({ ownerId: entrada.guild.ownerId }, miembro.id) || miembro.user.bot) {
    return;
  }
  let resultado: 'success' | 'failed' = 'success';
  let detalleError: string | undefined;
  try {
    await miembro.kick('Ralph: control de incorporaciones durante la emergencia');
  } catch (error) {
    resultado = 'failed';
    detalleError = errorMessage(error);
  }
  await deps.reposCasos.registrar({
    guildId: entrada.guild.id,
    moderatorId: entrada.guild.members.me?.id ?? 'ralph',
    targetId: miembro.id,
    type: 'kick',
    reason: 'Control de incorporaciones durante la emergencia'.slice(0, 500),
    outcome: resultado,
    status: resultado === 'success' ? 'applied' : 'failed',
    metadata: { automatica: true, emergencia: true, ...(detalleError !== undefined ? { error: detalleError } : {}) },
  });
  if (config.logChannelId !== null) {
    await enviarRegistro(entrada.guild.client, deps.logger, config.logChannelId, {
      guildId: entrada.guild.id,
      caso: null,
      tipo: 'kick',
      moderadorId: entrada.guild.members.me?.id ?? 'ralph',
      objetivoId: miembro.id,
      razon: 'Control de incorporaciones durante la emergencia',
      resultado,
      ...(detalleError !== undefined ? { detalle: detalleError } : {}),
    });
  }
}

interface ResultadoAccionAutomatica {
  readonly texto: string;
  readonly caso: number | null;
}

/** Aplica la acción automática configurada del detector que se activó. */
async function aplicarAccionAutomatica(
  entrada: EntradaMensaje,
  config: ConfigRalph,
  infraccion: Infraccion,
  alertaNumber: number,
): Promise<ResultadoAccionAutomatica> {
  const cfg = configDeDetector(config.protection, infraccion.detector);
  if (cfg === null || cfg.accion === 'ninguna') {
    return { texto: 'ninguna (solo alerta para revisión)', caso: null };
  }
  const deps = dependencias();
  const botId = entrada.guild.members.me?.id ?? 'ralph';
  const razon = `Ralph automático: ${infraccion.rule}`.slice(0, 500);

  if (cfg.accion === 'eliminar') {
    let resultado: 'success' | 'failed' = 'success';
    let detalleError: string | undefined;
    try {
      await entrada.borrar();
    } catch (error) {
      resultado = 'failed';
      detalleError = errorMessage(error);
    }
    const caso = await deps.reposCasos.registrar({
      guildId: entrada.guild.id,
      moderatorId: botId,
      targetId: entrada.autorId,
      type: 'purge',
      reason: `Eliminación automática: ${infraccion.rule}`.slice(0, 500),
      outcome: resultado,
      status: resultado === 'success' ? 'applied' : 'failed',
      metadata: { automatica: true, regla: infraccion.rule.slice(0, 300), alerta: alertaNumber, canal: entrada.canalId, ...(detalleError !== undefined ? { error: detalleError } : {}) },
    });
    return {
      texto: resultado === 'success' ? `mensaje eliminado (caso #${caso.caseNumber})` : `eliminación fallida (caso #${caso.caseNumber})`,
      caso: caso.caseNumber,
    };
  }

  if (cfg.accion === 'advertir') {
    const caso = await deps.reposCasos.registrar({
      guildId: entrada.guild.id,
      moderatorId: botId,
      targetId: entrada.autorId,
      type: 'warn',
      reason: razon,
      outcome: 'success',
      status: 'active',
      metadata: { automatica: true, regla: infraccion.rule.slice(0, 300), alerta: alertaNumber },
    });
    return { texto: `advertencia registrada (caso #${caso.caseNumber})`, caso: caso.caseNumber };
  }

  // Timeout automático: exige miembro conocido y jerarquía de Discord real.
  if (cfg.accion === 'timeout') {
    if (entrada.miembro === null) {
      return { texto: 'timeout no aplicado (miembro no resoluble)', caso: null };
    }
    const botMiembro = entrada.guild.members.me;
    if (botMiembro === null) {
      return { texto: 'timeout no aplicado (posición de Ralph no verificable)', caso: null };
    }
    const posicionObjetivo = entrada.miembro.roles.highest.position;
    const posicionBot = botMiembro.roles.highest.position;
    if (posicionObjetivo >= posicionBot || entrada.miembro.user.bot) {
      return { texto: 'timeout no aplicado (jerarquía de Discord o bot)', caso: null };
    }
    let resultado: 'success' | 'failed' = 'success';
    let detalleError: string | undefined;
    try {
      await aislar(entrada.miembro, cfg.timeoutMs, razon);
    } catch (error) {
      resultado = 'failed';
      detalleError = errorMessage(error);
    }
    const caso = await deps.reposCasos.registrar({
      guildId: entrada.guild.id,
      moderatorId: botId,
      targetId: entrada.autorId,
      type: 'timeout',
      reason: razon,
      durationMs: cfg.timeoutMs,
      outcome: resultado,
      status: resultado === 'success' ? 'active' : 'failed',
      metadata: { automatica: true, regla: infraccion.rule.slice(0, 300), alerta: alertaNumber, ...(detalleError !== undefined ? { error: detalleError } : {}) },
    });
    return {
      texto:
        resultado === 'success'
          ? `timeout de ${duracionLegible(cfg.timeoutMs)} (caso #${caso.caseNumber})`
          : `timeout fallido (caso #${caso.caseNumber}): ${detalleError}`,
      caso: caso.caseNumber,
    };
  }
  return { texto: 'ninguna', caso: null };
}

function configDeDetector(
  protection: ConfigRalph['protection'],
  detector: Infraccion['detector'],
): ConfigAntispam | ConfigMenciones | ConfigFiltros | null {
  if (detector === 'antispam') return protection.antispam;
  if (detector === 'menciones') return protection.menciones;
  if (detector === 'filtros') return protection.filtros;
  return null; // Anti-raid jamás sanciona automáticamente.
}

/** Publica el embed interactivo de la alerta en el canal de moderación y
 *  asocia su mensaje para que los botones la resuelvan incluso tras reinicios. */
async function publicarAlerta(cliente: Client, canalId: string | null, alerta: RalphAlert, accion: string): Promise<void> {
  if (canalId === null) {
    return;
  }
  const deps = dependencias();
  try {
    const canal = await cliente.channels.fetch(canalId);
    const destino = canal as unknown as { send(opciones: { embeds: unknown[]; components: unknown[] }): Promise<{ id: string }> } | null;
    if (destino === null || destino.send === undefined) {
      deps.logger.warn(`El canal de alertas '${canalId}' no es accesible.`);
      return;
    }
    const mensaje = await destino.send({ embeds: [embedAlerta(alerta, accion)], components: filasAccionesAlerta() });
    await deps.reposAlertas.asociarMensaje(alerta.guildId, alerta.alertNumber, mensaje.id);
  } catch (error) {
    deps.logger.warn(`No se pudo publicar la alerta #${alerta.alertNumber}: ${errorMessage(error)}`);
  }
}

async function configVigente(guildId: string): Promise<ConfigRalph | null> {
  const enCache = cacheConfig.get(guildId);
  if (enCache !== undefined && Date.now() - enCache.momento < TTL_CONFIG) {
    return enCache.config;
  }
  const config = await dependencias().reposConfig.leer(guildId);
  if (config !== null) {
    cacheConfig.set(guildId, { config, momento: Date.now() });
  }
  return config;
}

/** Registra un caso de moderación automática (actor: Ralph). */
export async function registrarCasoAutomatico(entrada: {
  readonly guildId: string;
  readonly botId: string;
  readonly tipo: TipoCaso;
  readonly razon: string;
  readonly targetId?: string;
  readonly durationMs?: number;
  readonly outcome: 'success' | 'failed';
  readonly estadoExito: EstadoCaso;
  readonly metadata?: Record<string, unknown>;
}): Promise<number> {
  const caso = await dependencias().reposCasos.registrar({
    guildId: entrada.guildId,
    moderatorId: entrada.botId,
    ...(entrada.targetId !== undefined ? { targetId: entrada.targetId } : {}),
    type: entrada.tipo,
    reason: entrada.razon.slice(0, 500),
    ...(entrada.durationMs !== undefined ? { durationMs: entrada.durationMs } : {}),
    outcome: entrada.outcome,
    status: entrada.outcome === 'success' ? entrada.estadoExito : 'failed',
    metadata: entrada.metadata,
  });
  return caso.caseNumber;
}

