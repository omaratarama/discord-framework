import { Client, Events, IntentsBitField } from 'discord.js';
import type { HealthReport } from '@framework/shared';
import type { Logger } from '@framework/logger';
import { BotStartupError } from '../errors';

export type IntentName = keyof typeof IntentsBitField.Flags;

const TIEMPO_MAXIMO_READY_MS = 30_000;

/** Conexión del bot con la API de Discord, gestionada por el núcleo. */
export class DiscordService {
  private client: Client | undefined;

  constructor(
    private readonly logger: Logger,
    private readonly intents: readonly IntentName[],
  ) {}

  async start(token: string): Promise<void> {
    const client = new Client({ intents: [...this.intents] });
    client.on('error', (error) => this.logger.error(`Error del cliente de Discord: ${error.message}`));
    client.on('warn', (message) => this.logger.warn(`Aviso del cliente de Discord: ${message}`));
    client.once(Events.ClientReady, (ready) => {
      this.logger.info(`Conectado a Discord como ${ready.user.tag}.`);
    });
    try {
      await client.login(token);
      await this.esperarReady(client);
    } catch (error) {
      client.destroy();
      const cause = error instanceof Error ? error.message : String(error);
      throw new BotStartupError(`No se pudo conectar a Discord: ${cause}`, { cause: error });
    }
    this.client = client;
  }

  private esperarReady(client: Client): Promise<void> {
    if (client.isReady()) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const alReady = (): void => {
        clearTimeout(temporizador);
        resolve();
      };
      const temporizador = setTimeout(() => {
        client.off(Events.ClientReady, alReady);
        reject(new BotStartupError(`Discord no informó 'ready' en ${TIEMPO_MAXIMO_READY_MS} ms.`));
      }, TIEMPO_MAXIMO_READY_MS);
      client.once(Events.ClientReady, alReady);
    });
  }

  async stop(): Promise<void> {
    const client = this.client;
    if (client === undefined) {
      return;
    }
    this.client = undefined;
    this.logger.info('Cerrando la conexión con Discord...');
    await client.destroy();
  }

  /** Cliente conectado; lanza si el servicio no está iniciado. */
  getClient(): Client {
    if (this.client === undefined) {
      throw new Error('El servicio de Discord no está iniciado.');
    }
    return this.client;
  }

  health(): HealthReport {
    const client = this.client;
    if (client === undefined) {
      return { healthy: false, detail: 'sin cliente de Discord' };
    }
    return client.isReady()
      ? { healthy: true, detail: 'cliente listo' }
      : { healthy: false, detail: 'cliente conectando o degradado' };
  }
}
