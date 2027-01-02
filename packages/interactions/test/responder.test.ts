import { describe, expect, it, vi } from 'vitest';
import { createResponder, InteractionStateError, type RespondableInteraction } from '@framework/interactions';

/** Interacción simulada: objeto estructural sin cast, con estado realista. */
function interaccionBase(overrides: Record<string, unknown> = {}): RespondableInteraction {
  const inter: Record<string, unknown> = {
    replied: false,
    deferred: false,
    ...overrides,
  };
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
  return inter as unknown as RespondableInteraction;
}

describe('createResponder: respuestas seguras', () => {
  it('delega reply en la interacción', async () => {
    const inter = interaccionBase();
    await createResponder(inter).reply({ content: 'hola' });
    expect(inter.reply).toHaveBeenCalledWith({ content: 'hola' });
  });

  it('rechaza una doble respuesta', async () => {
    const inter = interaccionBase();
    const respond = createResponder(inter);
    await respond.reply({ content: 'primera' });
    await expect(respond.reply({ content: 'segunda' })).rejects.toThrow(InteractionStateError);
    expect(inter.reply).toHaveBeenCalledTimes(1);
  });

  it('rechaza responder tras aplazar (prevención de doble confirmación)', async () => {
    const inter = interaccionBase();
    const respond = createResponder(inter);
    await respond.deferReply();
    await expect(respond.reply({ content: 'tardia' })).rejects.toThrow('ya fue respondida');
    expect(inter.reply).not.toHaveBeenCalled();
  });

  it('permite deferReply seguido de editReply', async () => {
    const inter = interaccionBase();
    const respond = createResponder(inter);
    await respond.deferReply({ flags: 'Ephemeral' });
    await respond.editReply({ content: 'resultado' });
    expect(inter.editReply).toHaveBeenCalledWith({ content: 'resultado' });
  });

  it('exige una respuesta previa para editReply y followUp', async () => {
    const respond = createResponder(interaccionBase());
    await expect(respond.editReply({ content: 'x' })).rejects.toThrow('requiere una respuesta');
    await expect(respond.followUp({ content: 'x' })).rejects.toThrow('requiere una respuesta');
  });

  it('respuesta efímera usa la bandera ephemeral', async () => {
    const inter = interaccionBase();
    await createResponder(inter).ephemeralReply('aviso');
    expect(inter.reply).toHaveBeenCalledWith({ content: 'aviso', ephemeral: true });
  });

  it('showModal solo antes de responder', async () => {
    const inter = interaccionBase();
    const respond = createResponder(inter);
    await respond.showModal({} as never);
    await expect(respond.showModal({} as never)).rejects.toThrow('showModal');
    expect(inter.showModal).toHaveBeenCalledTimes(1);
  });

  it('reporta operaciones no disponibles para el tipo de interacción', async () => {
    // null marca la operación como ausente en el tipo simulado.
    const inter = interaccionBase({ deferUpdate: null, update: null });
    const respond = createResponder(inter);
    await expect(respond.deferUpdate()).rejects.toThrow('no está disponible');
    await expect(respond.update({ content: 'x' })).rejects.toThrow('no está disponible');
  });

  it('propaga los fallos subyacentes (interacción expirada)', async () => {
    const inter = interaccionBase({
      reply: vi.fn(async () => {
        throw new Error('Interaction expired');
      }),
    });
    await expect(createResponder(inter).reply({ content: 'x' })).rejects.toThrow('Interaction expired');
  });
});
