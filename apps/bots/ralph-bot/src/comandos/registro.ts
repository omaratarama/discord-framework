import type { CommandDefinition } from '@framework/core';
import type { EntradaAyuda } from '../ayuda';
import { banCommand, ayudaBan } from './ban';
import { alertasCommand, ayudaAlertas } from './alertas';
import { emergenciaCommand, ayudaEmergencia } from './emergencia';
import { clearwarningsCommand, ayudaClearwarnings } from './clearwarnings';
import { configCommand, ayudaConfig } from './config';
import { helpCommand, ayudaHelp } from './help';
import { kickCommand, ayudaKick } from './kick';
import { lockCommand, ayudaLock } from './lock';
import { purgeCommand, ayudaPurge } from './purge';
import { setupCommand, ayudaSetup } from './setup';
import { startCommand, ayudaStart } from './start';
import { slowmodeCommand, ayudaSlowmode } from './slowmode';
import { timeoutCommand, ayudaTimeout } from './timeout';
import { unbanCommand, ayudaUnban } from './unban';
import { unlockCommand, ayudaUnlock } from './unlock';
import { untimeoutCommand, ayudaUntimeout } from './untimeout';
import { warnCommand, ayudaWarn } from './warn';
import { warningsCommand, ayudaWarnings } from './warnings';

/** Comandos de Ralph (fuente única de verdad junto a sus entradas de ayuda). */
export const comandosRalph: readonly CommandDefinition[] = [
  banCommand,
  unbanCommand,
  kickCommand,
  timeoutCommand,
  untimeoutCommand,
  warnCommand,
  warningsCommand,
  clearwarningsCommand,
  purgeCommand,
  slowmodeCommand,
  lockCommand,
  unlockCommand,
  setupCommand,
  startCommand,
  configCommand,
  helpCommand,
  emergenciaCommand,
  alertasCommand,
];

/** Ayuda de cada comando, co-locada con su implementación. */
export const entradasAyuda: Readonly<Record<string, EntradaAyuda>> = {
  ban: ayudaBan,
  unban: ayudaUnban,
  kick: ayudaKick,
  timeout: ayudaTimeout,
  untimeout: ayudaUntimeout,
  warn: ayudaWarn,
  warnings: ayudaWarnings,
  clearwarnings: ayudaClearwarnings,
  purge: ayudaPurge,
  slowmode: ayudaSlowmode,
  lock: ayudaLock,
  unlock: ayudaUnlock,
  setup: ayudaSetup,
  start: ayudaStart,
  config: ayudaConfig,
  help: ayudaHelp,
  emergencia: ayudaEmergencia,
  alertas: ayudaAlertas,
};
