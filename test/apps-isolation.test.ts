import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commonBotEnvFields, createBot, defineBot, object } from '@framework/core';

// Las pruebas se ejecutan desde la raíz del monorepo (npm test / npx vitest).
const raiz = process.cwd();

/** Dos bots ficticios independientes (equivalente a apps distintas). */
function botAislado(id: string) {
  return defineBot({
    id,
    name: `Bot ${id}`,
    envSchema: object({ ...commonBotEnvFields() }),
    intents: ['Guilds'],
  });
}

const definicionA = botAislado('iso-bot-a');
const definicionB = botAislado('iso-bot-b');

describe('aislamiento de configuración entre aplicaciones', () => {
  it('cada bot valida su propio origen de variables', () => {
    const botA = createBot(definicionA, {
      envSource: () => ({ DISCORD_TOKEN: 'token-a', LOG_LEVEL: 'debug' }),
    });
    const botB = createBot(definicionB, {
      envSource: () => ({ DISCORD_TOKEN: 'token-b', LOG_LEVEL: 'error' }),
    });
    expect(botA.env.DISCORD_TOKEN).toBe('token-a');
    expect(botB.env.DISCORD_TOKEN).toBe('token-b');
    expect(botA.env.LOG_LEVEL).not.toBe(botB.env.LOG_LEVEL);
    expect(botA.logger.scope).toBe('iso-bot-a');
    expect(botB.logger.scope).toBe('iso-bot-b');
  });

  it('las instancias mantienen estados independientes', async () => {
    const botA = createBot(definicionA, { envSource: () => ({}) });
    const botB = createBot(definicionB, { envSource: () => ({}) });
    await botA.start();
    expect(botA.state).toBe('started');
    expect(botB.state).toBe('created');
    await botA.stop();
    expect(botB.state).toBe('created');
  });

  it('el bot real declara su .env.example propio', () => {
    const ejemplo = readFileSync(join(raiz, 'apps', 'bots', 'ralph-bot', '.env.example'), 'utf8');
    expect(ejemplo).toContain('bot_ralph');
    expect(ejemplo).toContain('DISCORD_TOKEN');
  });
});
