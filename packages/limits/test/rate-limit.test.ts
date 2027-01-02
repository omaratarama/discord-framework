import { describe, expect, it } from 'vitest';
import { createLogger, type Logger } from '@framework/logger';
import {
  createMemoryLimitsStorage,
  createRateLimiter,
  LimitsConfigError,
  validarRateLimitPolicy,
} from '@framework/limits';
import type { ActionDescriptor } from '@framework/limits';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });
const accion = (commandName = 'tambor', userId = 'usuario-1'): ActionDescriptor => ({
  commandName,
  userId,
  guildId: 'servidor-1',
});

function limitador(namespace = 't:rl', reloj?: () => number) {
  const storage = createMemoryLimitsStorage({ namespace, ...(reloj !== undefined ? { now: reloj } : {}) });
  return createRateLimiter({ storage, logger, ...(reloj !== undefined ? { now: reloj } : {}) });
}

describe('RateLimiter (memoria): ventana fija', () => {
  it('limita N usos por ventana y reporta restantes y reinicio', async () => {
    const rl = limitador('t:ventana');
    const politica = { limit: 3, windowMs: 10_000 };
    const primera = await rl.consume(accion(), politica);
    expect(primera.allowed).toBe(true);
    expect(primera.remaining).toBe(2);
    expect(primera.resetMs).toBeGreaterThan(0);
    expect((await rl.consume(accion(), politica)).allowed).toBe(true);
    expect((await rl.consume(accion(), politica)).allowed).toBe(true);
    const cuarta = await rl.consume(accion(), politica);
    expect(cuarta.allowed).toBe(false);
    expect(cuarta.remaining).toBe(0);
  });

  it('tras la ventana la cuenta se reinicia', async () => {
    let ahora = 0;
    const reloj = (): number => ahora;
    const rl = limitador('t:ventana2', reloj);
    const politica = { limit: 2, windowMs: 1_000 };
    await rl.consume(accion(), politica);
    await rl.consume(accion(), politica);
    expect((await rl.consume(accion(), politica)).allowed).toBe(false);
    ahora = 1_001;
    expect((await rl.consume(accion(), politica)).allowed).toBe(true);
  });

  it('la concurrencia respeta el límite exacto: de 20 con límite 5 pasan 5', async () => {
    const rl = limitador('t:concurrente');
    const politica = { limit: 5, windowMs: 60_000 };
    const resultados = await Promise.all(
      Array.from({ length: 20 }, () => rl.consume(accion(), politica)),
    );
    expect(resultados.filter((r) => r.allowed)).toHaveLength(5);
    expect(resultados.filter((r) => !r.allowed)).toHaveLength(15);
  });

  it('alcances: por usuario, por servidor, por acción y bucket global', async () => {
    const rl = limitador('t:scopes-rl');
    const politica = { limit: 1, windowMs: 10_000 };

    expect((await rl.consume(accion('ping', 'ana'), { ...politica, scope: 'user' })).allowed).toBe(true);
    expect((await rl.consume(accion('ping', 'beto'), { ...politica, scope: 'user' })).allowed).toBe(true);

    expect((await rl.consume({ commandName: 'ping', userId: 'ana', guildId: 'g1' }, { ...politica, scope: 'guild' })).allowed).toBe(true);
    expect(
      (await rl.consume({ commandName: 'ping', userId: 'beto', guildId: 'g1' }, { ...politica, scope: 'guild' })).allowed,
    ).toBe(false);
    expect(
      (await rl.consume({ commandName: 'ping', userId: 'beto', guildId: 'g2' }, { ...politica, scope: 'guild' })).allowed,
    ).toBe(true);

    expect((await rl.consume(accion('ping'), { ...politica, scope: 'command' })).allowed).toBe(true);
    expect((await rl.consume(accion('ping', 'otro'), { ...politica, scope: 'command' })).allowed).toBe(false);

    expect((await rl.consume(accion('a'), { ...politica, scope: 'global', key: 'bus' })).allowed).toBe(true);
    expect((await rl.consume(accion('b'), { ...politica, scope: 'global', key: 'bus' })).allowed).toBe(false);
  });

  it('reset libera la ventana de la acción', async () => {
    const rl = limitador('t:reset-rl');
    const politica = { limit: 1, windowMs: 10_000 };
    await rl.consume(accion(), politica);
    expect((await rl.consume(accion(), politica)).allowed).toBe(false);
    expect(await rl.reset(accion(), politica)).toBe(true);
    expect((await rl.consume(accion(), politica)).allowed).toBe(true);
  });
});

describe('RateLimiter (memoria): cubo de fichas', () => {
  it('permite la ráfaga completa y recarga al ritmo de la ventana', async () => {
    let ahora = 0;
    const reloj = (): number => ahora;
    const rl = limitador('t:cubo', reloj);
    // 3 fichas cada 300 ms → ritmo 10 fichas/s.
    const politica = { limit: 3, windowMs: 300, algorithm: 'token-bucket' as const };
    for (let i = 0; i < 3; i += 1) {
      const r = await rl.consume(accion(), politica);
      expect(r.allowed).toBe(true);
      ahora += 1;
    }
    const cuarta = await rl.consume(accion(), politica);
    expect(cuarta.allowed).toBe(false);
    expect(cuarta.resetMs).toBeGreaterThan(0);
    ahora += 110; // ~1 ficha recargada al ritmo 1 ficha/100 ms
    expect((await rl.consume(accion(), politica)).allowed).toBe(true);
  });

  it('burst configurado amplía la capacidad inicial', async () => {
    let ahora = 0;
    const reloj = (): number => ahora;
    const rl = limitador('t:burst', reloj);
    const politica = { limit: 2, windowMs: 2_000, burst: 5, algorithm: 'token-bucket' as const };
    for (let i = 0; i < 5; i += 1) {
      expect((await rl.consume(accion(), politica)).allowed).toBe(true);
      ahora += 1;
    }
    expect((await rl.consume(accion(), politica)).allowed).toBe(false);
  });

  it('valida políticas y aísla limitadores entre bots', () => {
    expect(() => validarRateLimitPolicy({ limit: 0, windowMs: 100 })).toThrow(LimitsConfigError);
    expect(() => validarRateLimitPolicy({ limit: 1, windowMs: 0 })).toThrow(LimitsConfigError);
    expect(() => validarRateLimitPolicy({ limit: 1, windowMs: 100, scope: 'custom' })).toThrow(LimitsConfigError);
  });

  it('aislamiento entre limitadores (bots)', async () => {
    const a = limitador('bot-a:rl');
    const b = limitador('bot-b:rl');
    const politica = { limit: 1, windowMs: 10_000 };
    await a.consume(accion(), politica);
    expect((await b.consume(accion(), politica)).allowed).toBe(true);
  });
});
