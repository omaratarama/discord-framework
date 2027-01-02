import { EmbedBuilder, type ButtonInteraction } from 'discord.js';
import { buildCustomId, defineButtonHandler, type Responder } from '@framework/core';
import { errorMessage } from '@framework/shared';
import { estadoLegible } from '../auditoria';
import { dependencias } from '../dependencias';
import { duracionLegible } from '../duracion';
import { aislar, banear, expulsar } from '../moderacion/acciones';
import { aJerarquia, buscarMiembro, ejecutarYCRegistrar, prepararBase, verificarSancion, type BaseModeracion } from '../comandos/util';
import type { RalphAlert } from '../generated/prisma';
import { estadoAlertaLegible, embedAlerta } from '../proteccion/alertas';
import { textoMotivoRechazo } from '../autoridad';

const MENSAJE_PERMISO = 'No tienes un rol de Ralph autorizado para esta acción sobre alertas.';

/** Busca la alerta por el mensaje que publica sus botones (robusto a reinicios). */
async function alertaDelMensaje(interaction: ButtonInteraction): Promise<RalphAlert | null> {
  const guildId = interaction.guildId;
  const mensajeId = interaction.message.id;
  if (guildId === null) {
    return null;
  }
  return dependencias().reposAlertas.porMensaje(guildId, mensajeId);
}

/** Duración del timeout sugerida por la detección (o 10 minutos por defecto). */
function duracionSugerida(alerta: RalphAlert): number {
  const evidencia = alerta.evidence as Record<string, unknown> | null;
  const sugerida = evidencia?.['sugerenciaTimeoutMs'];
  return typeof sugerida === 'number' && sugerida >= 1_000 && sugerida <= 28 * 86_400_000 ? sugerida : 600_000;
}

interface ResultadoAccionAlerta {
  readonly caso: number | null;
  readonly texto: string;
}

/** Ejecuta la sanción pedida por el botón con las verificaciones de la Fase 1. */
async function sancionDesdeAlerta(
  base: BaseModeracion,
  alerta: RalphAlert,
  accion: 'advertir' | 'timeout' | 'expulsar' | 'banear',
): Promise<{ readonly ok: true; readonly resultado: ResultadoAccionAlerta } | { readonly ok: false; readonly motivo: string }> {
  const motivo = `Alerta #${alerta.alertNumber} (${alerta.rule.slice(0, 300)})`;
  if (accion === 'advertir') {
    const resultado = await ejecutarYCRegistrar(base, {
      tipo: 'warn',
      targetId: alerta.userId,
      razon: motivo,
      estadoExito: 'active',
      metadata: { desdeAlerta: true, alerta: alerta.alertNumber, detector: alerta.detector },
    }, async () => undefined);
    return { ok: true, resultado: { caso: resultado.casoNumber, texto: 'Advertencia aplicada.' } };
  }
  const miembro = await buscarMiembro(base.guild, alerta.userId);
  if (miembro === null) {
    return { ok: false, motivo: textoMotivoRechazo('objetivo-desconocido') };
  }
  // Jerarquía y excepciones de la Fase 1 re-verificadas AL PULSAR el botón.
  const rechazo = verificarSancion(base, aJerarquia(miembro));
  if (rechazo !== null) {
    return { ok: false, motivo: textoMotivoRechazo(rechazo) };
  }
  if (accion === 'timeout') {
    const ms = duracionSugerida(alerta);
    const resultado = await ejecutarYCRegistrar(base, {
      tipo: 'timeout',
      targetId: alerta.userId,
      razon: motivo,
      durationMs: ms,
      estadoExito: 'active',
      metadata: { desdeAlerta: true, alerta: alerta.alertNumber, detector: alerta.detector },
    }, () => aislar(miembro, ms, motivo));
    return {
      ok: true,
      resultado: {
        caso: resultado.casoNumber,
        texto: resultado.resultado === 'success' ? `Timeout de ${duracionLegible(ms)} aplicado.` : `Timeout rechazado por Discord: ${resultado.detalleError}`,
      },
    };
  }
  if (accion === 'expulsar') {
    const resultado = await ejecutarYCRegistrar(base, {
      tipo: 'kick',
      targetId: alerta.userId,
      razon: motivo,
      estadoExito: 'applied',
      metadata: { desdeAlerta: true, alerta: alerta.alertNumber, detector: alerta.detector },
    }, () => expulsar(miembro, motivo));
    return {
      ok: true,
      resultado: {
        caso: resultado.casoNumber,
        texto: resultado.resultado === 'success' ? 'Expulsión aplicada.' : `Expulsión rechazada por Discord: ${resultado.detalleError}`,
      },
    };
  }
  const resultado = await ejecutarYCRegistrar(base, {
    tipo: 'ban',
    targetId: alerta.userId,
    razon: motivo,
    estadoExito: 'applied',
    metadata: { desdeAlerta: true, alerta: alerta.alertNumber, detector: alerta.detector },
  }, () => banear(base.guild, alerta.userId, motivo, 0));
  return {
    ok: true,
    resultado: {
      caso: resultado.casoNumber,
      texto: resultado.resultado === 'success' ? 'Baneo aplicado.' : `Baneo rechazado por Discord: ${resultado.detalleError}`,
    },
  };
}

type AccionAlerta = 'advertir' | 'timeout' | 'expulsar' | 'banear' | 'borrar' | 'ignorar' | 'falso' | 'caso';

/** Handler común de botón de alerta: re-verifica autorización, reclama en
 *  exclusiva, ejecuta y resuelve; los errores liberan la alerta. */
function handlerAccion(accion: AccionAlerta, permiso: readonly string[]) {
  return defineButtonHandler({
    customId: buildCustomId({ namespace: 'alerta', name: accion, version: 'v1' }),
    permissions: permiso,
    denialMessage: MENSAJE_PERMISO,
    async handle({ interaction, respond }) {
      const guildId = interaction.guildId;
      if (guildId === null) {
        await respond.ephemeralReply('Los botones de alerta solo funcionan dentro de un servidor.');
        return;
      }
      const deps = dependencias();
      const alerta = await alertaDelMensaje(interaction);
      if (alerta === null) {
        await respond.ephemeralReply('Esta alerta ya no está disponible: se publicó antes de un reinicio o ya fue procesada.');
        return;
      }
      if (alerta.status !== 'pendiente') {
        await respond.ephemeralReply(
          alerta.status === 'en_revision'
            ? `La alerta #${alerta.alertNumber} ya está en revisión (por <@${alerta.processedById}>).`
            : `La alerta #${alerta.alertNumber} ya fue procesada (${estadoAlertaLegible(alerta.status)}).`,
        );
        return;
      }

      // Ver el caso es de solo lectura: no reclama ni sanciona.
      if (accion === 'caso') {
        await mostrarCaso(respond, alerta);
        return;
      }

      // Sanciones: jerarquía re-verificada ANTES de reclamar (la alerta
      // permanece pendiente si el moderador no puede ejecutarla).
      if (accion === 'advertir' || accion === 'timeout' || accion === 'expulsar' || accion === 'banear') {
        const base = await prepararBase(interaction);
        if ('error' in base) {
          await respond.ephemeralReply(base.error);
          return;
        }
        const objetivo = (await buscarMiembro(base.guild, alerta.userId)) ?? null;
        if (accion !== 'advertir' && objetivo === null) {
          await respond.ephemeralReply(textoMotivoRechazo('objetivo-desconocido'));
          return;
        }
        if (objetivo !== null) {
          const rechazo = verificarSancion(base, aJerarquia(objetivo));
          if (rechazo !== null) {
            await respond.ephemeralReply(`No se ejecutó nada: ${textoMotivoRechazo(rechazo)}`);
            return;
          }
        }
        const reclamo = await deps.reposAlertas.reclamar(guildId, alerta.alertNumber, interaction.user.id);
        if (reclamo !== 'reclamada') {
          await responderReclamo(respond, deps, guildId, alerta, reclamo);
          return;
        }
        try {
          const resultado = await sancionDesdeAlerta(base, alerta, accion);
          if (resultado.ok) {
            await deps.reposAlertas.resolver(guildId, alerta.alertNumber, 'resuelta', { caseNumber: resultado.resultado.caso ?? undefined, processedById: interaction.user.id });
            await finalizarEmbed(respond, guildId, alerta.alertNumber, resultado.resultado.texto);
          } else {
            await deps.reposAlertas.liberar(guildId, alerta.alertNumber);
            await respond.ephemeralReply(`No se ejecutó nada: ${resultado.motivo}`);
          }
        } catch (error) {
          await deps.reposAlertas.liberar(guildId, alerta.alertNumber);
          await respond.ephemeralReply(`Error al ejecutar la acción: ${errorMessage(error)}`);
        }
        return;
      }

      // Borrar el mensaje infractor: requiere canal accesible.
      if (accion === 'borrar') {
        const base = await prepararBase(interaction);
        if ('error' in base) {
          await respond.ephemeralReply(base.error);
          return;
        }
        const reclamo = await deps.reposAlertas.reclamar(guildId, alerta.alertNumber, interaction.user.id);
        if (reclamo !== 'reclamada') {
          await responderReclamo(respond, deps, guildId, alerta, reclamo);
          return;
        }
        try {
          const canal = alerta.channelId !== null
            ? (await interaction.client.channels.fetch(alerta.channelId).catch(() => null))
            : null;
          const gestorMensajes = (canal as { messages?: { delete(id: string, razon?: string): Promise<unknown> } } | null)?.messages;
          if (gestorMensajes === undefined || gestorMensajes === null) {
            await deps.reposAlertas.liberar(guildId, alerta.alertNumber);
            await respond.ephemeralReply('El canal del mensaje ya no es accesible: no se puede borrar.');
            return;
          }
          await gestorMensajes.delete(alerta.messageId ?? '', 'Ralph: limpieza desde alerta');
          const resultado = await ejecutarYCRegistrar(base, {
            tipo: 'purge',
            targetId: alerta.userId,
            razon: `Borrado desde alerta #${alerta.alertNumber}: ${alerta.rule.slice(0, 300)}`,
            estadoExito: 'applied',
            metadata: { desdeAlerta: true, alerta: alerta.alertNumber, canal: alerta.channelId },
          }, async () => undefined);
          await deps.reposAlertas.resolver(guildId, alerta.alertNumber, 'resuelta', { caseNumber: resultado.casoNumber, processedById: interaction.user.id });
          await finalizarEmbed(respond, guildId, alerta.alertNumber, 'Mensaje borrado.');
        } catch (error) {
          await deps.reposAlertas.liberar(guildId, alerta.alertNumber);
          await respond.ephemeralReply(`No se pudo borrar el mensaje (puede que ya no exista): ${errorMessage(error)}`);
        }
        return;
      }

      // Ignorar / marcar falso positivo: reclaman y cierran la alerta.
      const reclamo = await deps.reposAlertas.reclamar(guildId, alerta.alertNumber, interaction.user.id);
      if (reclamo !== 'reclamada') {
        await responderReclamo(respond, deps, guildId, alerta, reclamo);
        return;
      }
      const estadoFinal = accion === 'ignorar' ? 'descartada' : 'falso_positivo';
      await deps.reposAlertas.resolver(guildId, alerta.alertNumber, estadoFinal, { processedById: interaction.user.id });
      await finalizarEmbed(respond, guildId, alerta.alertNumber, accion === 'ignorar' ? 'Alerta ignorada.' : 'Marcada como falso positivo.');
    },
  });
}

async function responderReclamo(
  respond: Responder,
  deps: ReturnType<typeof dependencias>,
  guildId: string,
  alerta: RalphAlert,
  reclamo: string,
): Promise<void> {
  if (reclamo === 'inexistente') {
    await respond.ephemeralReply('La alerta no existe.');
    return;
  }
  const vigente = await deps.reposAlertas.leer(guildId, alerta.alertNumber);
  await respond.ephemeralReply(
    vigente?.status === 'en_revision'
      ? `La alerta #${alerta.alertNumber} ya está en revisión (por <@${vigente.processedById}>): no se ejecuta nada duplicado.`
      : `La alerta #${alerta.alertNumber} ya fue procesada.`,
  );
}

async function finalizarEmbed(
  respond: Responder,
  guildId: string,
  alertNumber: number,
  texto: string,
): Promise<void> {
  const alerta = await dependencias().reposAlertas.leer(guildId, alertNumber);
  await respond.deferUpdate();
  if (alerta === null) {
    await respond.editReply({ embeds: [], components: [] });
    return;
  }
  const embed = embedAlerta(alerta).addFields({ name: 'Resolución', value: texto.slice(0, 900) });
  await respond.editReply({ embeds: [embed], components: [] });
}

async function mostrarCaso(
  respond: Responder,
  alerta: RalphAlert,
): Promise<void> {
  if (alerta.caseNumber === null) {
    await respond.ephemeralReply('Esta alerta aún no tiene un caso vinculado (no se aplicó sanción).');
    return;
  }
  const caso = await dependencias().reposCasos.historialDeUsuario(alerta.guildId, alerta.userId)
    .then((casos) => casos.find((c) => c.caseNumber === alerta.caseNumber));
  if (caso === undefined) {
    await respond.ephemeralReply('El caso vinculado no se encontró en el historial.');
    return;
  }
  const embed = new EmbedBuilder()
    .setTitle(`Caso #${caso.caseNumber} · ${caso.type}`)
    .setColor(0x5865f2)
    .addFields(
      { name: 'Estado', value: estadoLegible(caso.status), inline: true },
      { name: 'Resultado', value: caso.outcome === 'success' ? '✅ aplicado' : '❌ fallido', inline: true },
      { name: 'Motivo', value: (caso.reason ?? '—').slice(0, 900) },
    );
  await respond.ephemeralReply({ embeds: [embed] });
}

/** Botones de acción sobre alertas (customIds estáticos; la alerta se
 *  identifica por el mensaje que los contiene y se re-verifica en la base). */
export const alertaHandlers = [
  handlerAccion('advertir', ['ralph.warn']),
  handlerAccion('timeout', ['ralph.timeout']),
  handlerAccion('expulsar', ['ralph.kick']),
  handlerAccion('banear', ['ralph.ban']),
  handlerAccion('borrar', ['ralph.purge']),
  handlerAccion('ignorar', ['ralph.warn']),
  handlerAccion('falso', ['ralph.warn']),
  handlerAccion('caso', ['ralph.warnings']),
] as const;
