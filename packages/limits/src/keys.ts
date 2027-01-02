import { LimitsConfigError } from './errors';
import type { ActionDescriptor, LimitScope } from './types';

/**
 * Clave de almacenamiento para una política: el alcance decide qué comparte
 * el límite (usuario, servidor, la acción completa, un bucket global o una
 * clave explícita). La clave nunca cruza bots: el almacenamiento aplicado ya
 * está aislado por prefijo.
 */
export function claveDeLimites(sistema: 'cd' | 'rl', action: ActionDescriptor, scope: LimitScope, key?: string): string {
  const identificador = action.commandName;
  switch (scope) {
    case 'user': {
      if (action.userId === null || action.userId === undefined) {
        throw new LimitsConfigError(
          `El alcance 'user' de '${identificador}' exige usuario identificado (interacción anónima).`,
        );
      }
      return `${sistema}:u:${identificador}:${action.userId}`;
    }
    case 'guild': {
      const guildId = action.guildId ?? null;
      if (guildId === null || guildId === undefined || guildId === '') {
        throw new LimitsConfigError(`El alcance 'guild' de '${identificador}' exige un servidor (guildId).`);
      }
      return `${sistema}:g:${guildId}:${identificador}`;
    }
    case 'command':
      return `${sistema}:c:${identificador}`;
    case 'global':
      return `${sistema}:x:${key ?? 'default'}`;
    case 'custom':
      return `${sistema}:k:${key ?? ''}`;
  }
}
