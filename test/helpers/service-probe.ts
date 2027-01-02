import { createConnection } from 'node:net';

/** Comprueba si un host:puerto TCP acepta conexiones (para detectar servicios locales). */
export async function isTcpHostOpen(host: string, port: number, timeoutMs = 600): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const finalizar = (resultado: boolean): void => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(resultado);
    };
    socket.setTimeout(timeoutMs, () => finalizar(false));
    socket.once('connect', () => finalizar(true));
    socket.once('error', () => finalizar(false));
  });
}
