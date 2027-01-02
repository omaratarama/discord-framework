import type { InteractionHandlerDefinition } from '@framework/core';
import {
  asistenteCancelar,
  asistenteCanal,
  asistenteExcepcionesOmitir,
  asistenteGuardar,
  asistenteProteccionActivar,
  asistenteProteccionOmitir,
  asistenteRoles,
  asistenteSanciones,
} from './asistente';
import {
  asistenteAbrirExcepciones,
  asistenteAbrirFormulario,
  asistenteExcepciones,
  asistentePersonalizada,
} from './asistente-formularios';
import {
  configCanal,
  configCanalOmitir,
  configExcepciones,
  configExcepcionesModal,
  configForm,
  configNivel,
  configPersonalizada,
  configRoles,
  configSanciones,
} from './config-handlers';
import { configProteccion, configProteccionForm, configProteccionModal } from './proteccion-handlers';
import { alertaHandlers } from './alerta-handlers';

/** Handlers de interacción de Ralph: asistente de /setup y gestión de /config. */
export const interaccionesRalph: readonly InteractionHandlerDefinition[] = [
  ...asistenteRoles,
  asistenteCanal,
  asistenteSanciones,
  asistenteExcepcionesOmitir,
  asistenteGuardar,
  asistenteCancelar,
  asistenteAbrirFormulario,
  asistentePersonalizada,
  asistenteAbrirExcepciones,
  asistenteExcepciones,
  configNivel,
  ...configRoles,
  configCanal,
  configCanalOmitir,
  configSanciones,
  configForm,
  configPersonalizada,
  configExcepciones,
  configExcepcionesModal,
  asistenteProteccionActivar,
  asistenteProteccionOmitir,
  configProteccion,
  configProteccionForm,
  configProteccionModal,
  ...alertaHandlers,
];
