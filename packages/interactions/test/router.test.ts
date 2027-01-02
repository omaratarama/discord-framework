import { describe, expect, it, vi } from 'vitest';
import {
  buildCustomId,
  createInteractionRouter,
  defineButtonHandler,
  defineModalHandler,
  defineSelectHandler,
  InteractionRegistrationError,
  InteractionStateError,
  type ParsedCustomId,
} from '@framework/interactions';
import { createLogger, type Logger } from '@framework/logger';
import {
  asBase,
  fakeButton,
  fakeChatInput,
  fakeModal,
  fakeSelect,
} from '../../../test/helpers/discord-mocks';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const ID_BOTON = buildCustomId({ namespace: 'ping', name: 'refrescar' });
const ID_MENU = buildCustomId({ namespace: 'menu', name: 'elegir' });
const ID_MODAL = buildCustomId({ namespace: 'saludo', name: 'formulario' });

/** Forma mínima del contexto que estas pruebas inspeccionan. */
interface ContextoBoton {
  readonly parsed: ParsedCustomId | null;
  readonly botId: string;
  readonly respond: { ephememeral?: unknown };
  readonly interaction: { customId: string };
}

describe('registro de handlers', () => {
  it('rechaza identificadores que no siguen la estrategia del framework', () => {
    expect(() => defineButtonHandler({ customId: 'suelto', handle: () => undefined })).toThrow(
      InteractionRegistrationError,
    );
    expect(() => defineButtonHandler({ customId: '', handle: () => undefined })).toThrow(
      InteractionRegistrationError,
    );
  });

  it('rechaza duplicados por kind y customId', () => {
    const router = createInteractionRouter({ logger });
    router.register(defineButtonHandler({ customId: ID_BOTON, handle: () => undefined }));
    expect(() => router.register(defineButtonHandler({ customId: ID_BOTON, handle: () => undefined }))).toThrow(
      InteractionRegistrationError,
    );
    // El mismo customId en otro kind no colisiona.
    expect(() => router.register(defineSelectHandler({ customId: ID_BOTON, handle: () => undefined }))).not.toThrow();
  });
});

describe('enrutado centralizado', () => {
  it('enruta botones al handler registrado y entrega contexto tipado', async () => {
    let recibido: ContextoBoton | undefined;
    const router = createInteractionRouter({ logger, botId: 'prueba' });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        handle: (contexto) => {
          recibido = contexto as ContextoBoton;
        },
      }),
    );

    const resultado = await router.handle(fakeButton());
    expect(resultado).toBe('handled');
    if (recibido === undefined) {
      throw new Error('el handler de botón no recibió contexto');
    }
    expect(recibido.parsed).toEqual({ namespace: 'ping', name: 'refrescar', version: 'v1', args: [] });
    expect(recibido.botId).toBe('prueba');
    expect(recibido.respond).toBeDefined();
    expect(recibido.interaction.customId).toBe(ID_BOTON);
  });

  it('enruta menús de selección', async () => {
    const handle = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger });
    router.register(defineSelectHandler({ customId: ID_MENU, handle }));

    const resultado = await router.handle(fakeSelect());
    expect(resultado).toBe('handled');
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('enruta envíos de modal y expone los campos tipados', async () => {
    let nombre = '';
    const router = createInteractionRouter({ logger });
    router.register(
      defineModalHandler({
        customId: ID_MODAL,
        handle: ({ interaction }) => {
          nombre = interaction.fields.getTextInputValue('nombre');
        },
      }),
    );

    const resultado = await router.handle(fakeModal());
    expect(resultado).toBe('handled');
    expect(nombre).toBe('Ana');
  });

  it('ignora comandos de barra y otros tipos no gestionados', async () => {
    const router = createInteractionRouter({ logger });
    router.register(defineButtonHandler({ customId: ID_BOTON, handle: () => undefined }));

    expect(await router.handle(fakeChatInput())).toBe('ignored');
    expect(
      await router.handle(
        asBase({
          isChatInputCommand: () => false,
          isButton: () => false,
          isAnySelectMenu: () => false,
          isModalSubmit: () => false,
        }),
      ),
    ).toBe('ignored');
  });

  it('gestiona identificadores desconocidos con respuesta efímera por defecto', async () => {
    const router = createInteractionRouter({ logger });
    const inter = fakeButton();
    const resultado = await router.handle(inter);
    expect(resultado).toBe('unknown');
    expect(inter.reply).toHaveBeenCalledWith({ content: 'Este componente ya no está disponible.', ephemeral: true });
  });

  it('admite un manejador personalizado de desconocidos', async () => {
    const onUnknown = vi.fn(async () => undefined);
    const router = createInteractionRouter({ logger, onUnknown });
    const inter = fakeButton({ customId: 'otro:desconocido:v9' });
    await router.handle(inter);
    expect(onUnknown).toHaveBeenCalledTimes(1);
    expect(inter.reply).not.toHaveBeenCalled();
  });

  it('aísla los errores del handler y disculpa de forma efímera', async () => {
    const router = createInteractionRouter({ logger });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        handle: () => {
          throw new Error('fallo simulado');
        },
      }),
    );
    const inter = fakeButton();
    const resultado = await router.handle(inter);
    expect(resultado).toBe('error');
    expect(inter.reply).toHaveBeenCalledWith({ content: expect.stringContaining('falló'), ephemeral: true });
  });

  it('no intenta disculparse si el handler ya había respondido', async () => {
    const router = createInteractionRouter({ logger });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        handle: async ({ respond }) => {
          await respond.reply({ content: 'ok' });
          throw new Error('fallo tras responder');
        },
      }),
    );
    const inter = fakeButton();
    const resultado = await router.handle(inter);
    expect(resultado).toBe('error');
    expect(inter.reply).toHaveBeenCalledTimes(1);
  });

  it('previene la doble confirmación de un handler', async () => {
    let dobleConfirmacionEvitada = false;
    const router = createInteractionRouter({ logger });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        handle: async ({ respond }) => {
          await respond.update({ content: 'primera' });
          try {
            await respond.update({ content: 'segunda' });
          } catch (error) {
            dobleConfirmacionEvitada = error instanceof InteractionStateError;
          }
        },
      }),
    );
    const inter = fakeButton();

    const resultado = await router.handle(inter);
    expect(resultado).toBe('handled');
    expect(dobleConfirmacionEvitada).toBe(true);
    expect(inter.update).toHaveBeenCalledTimes(1);
  });

  it('tolera interacciones expiradas sin romperse', async () => {
    const router = createInteractionRouter({ logger });
    router.register(
      defineButtonHandler({
        customId: ID_BOTON,
        handle: async ({ respond }) => {
          await respond.reply({ content: 'tardia' });
        },
      }),
    );
    const inter = fakeButton({
      reply: vi.fn(async () => {
        throw new Error('Unknown interaction'); // interacción ya expirada
      }),
    });

    const resultado = await router.handle(inter);
    expect(resultado).toBe('error');
    // Intento del handler e intento de disculpa: ambos fallan y quedan registrados.
    expect(inter.reply).toHaveBeenCalledTimes(2);
  });

  it('aísla los registros entre bots (instancias independientes)', async () => {
    const handleA = vi.fn(async () => undefined);
    const handleB = vi.fn(async () => undefined);
    const routerA = createInteractionRouter({ logger, botId: 'a' });
    const routerB = createInteractionRouter({ logger, botId: 'b' });
    routerA.register(defineButtonHandler({ customId: ID_BOTON, handle: handleA }));
    routerB.register(defineButtonHandler({ customId: ID_BOTON, handle: handleB }));

    await routerA.handle(fakeButton());
    expect(handleA).toHaveBeenCalledTimes(1);
    expect(handleB).not.toHaveBeenCalled();

    // El menú no está registrado en B: interacción desconocida.
    expect(await routerB.handle(fakeSelect())).toBe('unknown');
    expect(handleB).toHaveBeenCalledTimes(0);
  });
});
