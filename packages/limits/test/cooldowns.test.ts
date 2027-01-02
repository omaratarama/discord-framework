import { describe, expect, it } from 'vitest';
import { createLogger, type Logger } from '@framework/logger';
import {
  createCooldownManager,
  createMemoryLimitsStorage,
  LimitsConfigError,
  validarCooldownPolicy,
  formatarDuracion,
} from '@framework/limits';
import type { ActionDescriptor } from '@framework/limits';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const accion = (commandName = 'daily', userId = 'usuario-1'): ActionDescriptor => ({
  commandName,
  userId,
  guildId: 'servidor-1',
});

function gestor(namespace = 't:limits', reloj?: () => number) {
  const storage = createMemoryLimitsStorage({ namespace, ...(reloj !== undefined ? { now: reloj } : {}) });
  return createCooldownManager({ storage, logger });
}

describe('CooldownManager (memoria)', () => {
  it('consume el cooldown y rechaza dentro de la duración con restante', async () => {
    const cooldowns = gestor();
    const politica = { duration: 1_000, scope: 'user' as const };
    expect((await cooldowns.consume(accion(), politica)).allowed).toBe(true);
    const segundo = await cooldowns.consume(accion(), politica);
    expect(segundo.allowed).toBe(false);
    expect(segundo.remainingMs).toBeGreaterThan(900);
    expect(segundo.remainingMs).toBeLessThanOrEqual(1_000);
  });

  it('expira tras la duración y permite de nuevo', async () => {
    let ahora = 0;
    const reloj = (): number => ahora;
    const cooldowns = gestor('t:expira', reloj);
    const politica = { duration: 500 };
    expect((await cooldowns.consume(accion(), politica)).allowed).toBe(true);
    ahora = 501;
    expect((await cooldowns.consume(accion(), politica)).allowed).toBe(true);
  });

  it('consultar el restante no consume el cooldown', async () => {
    const cooldowns = gestor('t:peek');
    const politica = { duration: 10_000 };
    await cooldowns.consume(accion(), politica);
    expect(await cooldowns.remaining(accion(), politica)).toBeGreaterThan(9_000);
    expect((await cooldowns.consume(accion(), politica)).allowed).toBe(false);
  });

  it('reset elimina el cooldown y devuelve si existía', async () => {
    const cooldowns = gestor('t:reset');
    const politica = { duration: 60_000 };
    await cooldowns.consume(accion(), politica);
    expect(await cooldowns.reset(accion(), politica)).toBe(true);
    expect(await cooldowns.reset(accion(), politica)).toBe(false);
    expect((await cooldowns.consume(accion(), politica)).allowed).toBe(true);
  });

  it('alcances: usuario, servidor, comando, global y clave personalizada', async () => {
    const cooldowns = gestor('t:scopes');
    const politica = { duration: 10_000 };

    // usuario: dos usuarios distintos no comparten
    await cooldowns.consume(accion('daily', 'ana'), { ...politica, scope: 'user' });
    expect((await cooldowns.consume(accion('daily', 'beto'), { ...politica, scope: 'user' })).allowed).toBe(true);

    // servidor: mismo servidor comparte, otro no
    await cooldowns.consume({ commandName: 'daily', userId: 'ana', guildId: 'g1' }, { ...politica, scope: 'guild' });
    expect(
      (await cooldowns.consume({ commandName: 'daily', userId: 'beto', guildId: 'g1' }, { ...politica, scope: 'guild' })).allowed,
    ).toBe(false);
    expect(
      (await cooldowns.consume({ commandName: 'daily', userId: 'beto', guildId: 'g2' }, { ...politica, scope: 'guild' })).allowed,
    ).toBe(true);

    // comando: todos los usuarios del comando comparten
    await cooldowns.consume(accion('global'), { ...politica, scope: 'command' });
    expect((await cooldowns.consume(accion('global', 'cualquiera'), { ...politica, scope: 'command' })).allowed).toBe(false);
    expect((await cooldowns.consume(accion('otro', 'cualquiera'), { ...politica, scope: 'command' })).allowed).toBe(true);

    // global: bucket compartido entre acciones distintas
    await cooldowns.consume(accion('a'), { ...politica, scope: 'global', key: 'bus' });
    expect((await cooldowns.consume(accion('b'), { ...politica, scope: 'global', key: 'bus' })).allowed).toBe(false);

    // personalizada
    await cooldowns.consume(accion('c'), { ...politica, scope: 'custom', key: 'clave-1' });
    expect((await cooldowns.consume(accion('d'), { ...politica, scope: 'custom', key: 'clave-1' })).allowed).toBe(false);
    expect((await cooldowns.consume(accion('d'), { ...politica, scope: 'custom', key: 'clave-2' })).allowed).toBe(true);
  });

  it('alcance user sin usuario identificado produce error claro', async () => {
    const cooldowns = gestor('t:anon');
    await expect(
      cooldowns.consume({ commandName: 'x', userId: null }, { duration: 100, scope: 'user' }),
    ).rejects.toThrow(LimitsConfigError);
  });

  it('la concurrencia no supera el cooldown: una sola concede', async () => {
    const cooldowns = gestor('t:concurrente');
    const politica = { duration: 5_000 };
    const resultados = await Promise.all(
      Array.from({ length: 10 }, () => cooldowns.consume(accion(), politica)),
    );
    expect(resultados.filter((r) => r.allowed)).toHaveLength(1);
    expect(resultados.filter((r) => !r.allowed)).toHaveLength(9);
  });

  it('el fallo del almacenamiento aplica la política configurada (deny/allow)', async () => {
    const fallo = {
      consumeCooldown: async (): Promise<number> => {
        throw new Error('redis caído');
      },
      peekCooldown: async (): Promise<number> => 0,
      clearCooldown: async (): Promise<boolean> => false,
      consumeWindow: async (): Promise<{ count: number; resetMs: number }> => {
        throw new Error('redis caído');
      },
      consumeToken: async (): Promise<{ allowed: boolean; waitMs: number; tokens: number }> => {
        throw new Error('redis caído');
      },
      clearExpired: async (): Promise<number> => 0,
      stop: async (): Promise<void> => undefined,
    };
    const cerrado = createCooldownManager({ storage: fallo, logger });
    const abierto = createCooldownManager({ storage: fallo, logger, onStorageFailure: 'allow' });
    const politica = { duration: 1_000 };
    expect((await cerrado.consume(accion(), politica)).allowed).toBe(false);
    const degradado = await abierto.consume(accion(), politica);
    expect(degradado.allowed).toBe(true);
    expect(degradado.degraded).toBe(true);
  });

  it('aislamiento: dos gestores (bots) con namespaces distintos no comparten', async () => {
    const a = gestor('bot-a:limits');
    const b = gestor('bot-b:limits');
    const politica = { duration: 10_000 };
    await a.consume(accion(), politica);
    expect((await b.consume(accion(), politica)).allowed).toBe(true);
  });

  it('valida políticas inválidas y formatea duraciones', () => {
    expect(() => validarCooldownPolicy({ duration: 0 })).toThrow(LimitsConfigError);
    expect(() => validarCooldownPolicy({ duration: 100, scope: 'custom' })).toThrow(LimitsConfigError);
    expect(formatarDuracion(45_000)).toBe('45 s');
    expect(formatarDuracion(200_000)).toBe('3 min 20 s');
    expect(formatarDuracion(7_200_000)).toBe('2 h');
  });
});
