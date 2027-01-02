import { vi } from 'vitest';
import type {
  AnySelectMenuInteraction,
  BaseInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  Client,
  ModalSubmitInteraction,
} from 'discord.js';

/**
 * Simulacros mínimos de interacciones y clientes de discord.js para pruebas.
 * Único punto del proyecto con aserciones de tipos hacia clases de la
 * biblioteca: los objetos solo implementan el subconjunto que consume el
 * framework. Las respuestas actualizan `replied`/`deferred` como hace
 * discord.js, de modo que los guardas de estado del `Responder` se ejercitan
 * de forma realista; los overrides se aplican antes de instalar los
 * simulacros por defecto, de forma que una respuesta personalizada no se
 * pisa. Incluyen los datos de autorización (usuario, servidor y permisos
 * nativos del miembro) que consumen dispatcher y enrutador.
 */

export function asBase(partial: object): BaseInteraction {
  return partial as unknown as BaseInteraction;
}

export function asChatInput(partial: object): ChatInputCommandInteraction {
  return partial as unknown as ChatInputCommandInteraction;
}

export function asButton(partial: object): ButtonInteraction {
  return partial as unknown as ButtonInteraction;
}

export function asSelect(partial: object): AnySelectMenuInteraction {
  return partial as unknown as AnySelectMenuInteraction;
}

export function asModal(partial: object): ModalSubmitInteraction {
  return partial as unknown as ModalSubmitInteraction;
}

export function asClient(partial: object): Client {
  return partial as unknown as Client;
}

export function fakeClient(overrides: Record<string, unknown> = {}): Client {
  return asClient({
    on: vi.fn(),
    once: vi.fn(),
    off: vi.fn(),
    ...overrides,
  });
}

/** Datos de autorización comunes a todas las interacciones simuladas. */
function datosAutorizacion(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    user: { id: 'usuario-prueba' },
    guildId: null,
    memberPermissions: { toArray: () => [] as string[] },
    ...overrides,
  };
}

/** Operaciones de respuesta con estado, compartidas por los simulacros. */
function instalarRespuestas(inter: Record<string, unknown>): void {
  const operaciones: Record<string, unknown> = {
    reply: vi.fn(async () => {
      inter['replied'] = true;
      return undefined;
    }),
    deferReply: vi.fn(async () => {
      inter['deferred'] = true;
      return undefined;
    }),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined),
    deferUpdate: vi.fn(async () => {
      inter['deferred'] = true;
      return undefined;
    }),
    update: vi.fn(async () => {
      inter['replied'] = true;
      return undefined;
    }),
    showModal: vi.fn(async () => {
      inter['replied'] = true;
      return undefined;
    }),
  };
  for (const [clave, operacion] of Object.entries(operaciones)) {
    if (inter[clave] === undefined) {
      inter[clave] = operacion;
    }
  }
}

/** Interacción de comando de barra con discriminantes y opciones simuladas. */
export function fakeChatInput(overrides: Record<string, unknown> = {}): ChatInputCommandInteraction {
  const inter: Record<string, unknown> = {
    commandName: 'ping',
    replied: false,
    deferred: false,
    isChatInputCommand: () => true,
    isButton: () => false,
    isAnySelectMenu: () => false,
    isModalSubmit: () => false,
    options: {
      getSubcommandGroup: vi.fn(() => null),
      getSubcommand: vi.fn(() => null),
    },
    client: fakeClient(),
    ...datosAutorizacion({}),
    ...overrides,
  };
  instalarRespuestas(inter);
  return asChatInput(inter);
}

/** Interacción de botón con customId configurable. */
export function fakeButton(overrides: Record<string, unknown> = {}): ButtonInteraction {
  const inter: Record<string, unknown> = {
    customId: 'ping:refrescar:v1',
    replied: false,
    deferred: false,
    isChatInputCommand: () => false,
    isButton: () => true,
    isAnySelectMenu: () => false,
    isModalSubmit: () => false,
    client: fakeClient(),
    ...datosAutorizacion({}),
    ...overrides,
  };
  instalarRespuestas(inter);
  return asButton(inter);
}

/** Interacción de menú de selección con customId configurable. */
export function fakeSelect(overrides: Record<string, unknown> = {}): AnySelectMenuInteraction {
  const inter: Record<string, unknown> = {
    customId: 'menu:elegir:v1',
    replied: false,
    deferred: false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isAnySelectMenu: () => true,
    isModalSubmit: () => false,
    client: fakeClient(),
    ...datosAutorizacion({}),
    ...overrides,
  };
  instalarRespuestas(inter);
  return asSelect(inter);
}

/** Interacción de envío de modal con campos de texto simulados. */
export function fakeModal(overrides: Record<string, unknown> = {}): ModalSubmitInteraction {
  const inter: Record<string, unknown> = {
    customId: 'saludo:formulario:v1',
    replied: false,
    deferred: false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isAnySelectMenu: () => false,
    isModalSubmit: () => true,
    client: fakeClient(),
    fields: { getTextInputValue: vi.fn(() => 'Ana') },
    ...datosAutorizacion({}),
    ...overrides,
  };
  instalarRespuestas(inter);
  return asModal(inter);
}
