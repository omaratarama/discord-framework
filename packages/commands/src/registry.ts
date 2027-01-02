import type { RESTPostAPIApplicationCommandsJSONBody } from 'discord.js';
import { CommandRegistrationError } from './errors';
import type { CommandDefinition } from './types';

/**
 * Registro de comandos de un bot. Instancia por bot: no comparte estado con
 * otros registros.
 */
export class CommandRegistry {
  private readonly comandos = new Map<string, CommandDefinition>();

  /** Registra un comando; lanza si el nombre ya existe en el registro. */
  register(command: CommandDefinition): this {
    if (this.comandos.has(command.name)) {
      throw new CommandRegistrationError(`Ya existe un comando registrado con el nombre '${command.name}'.`);
    }
    this.comandos.set(command.name, command);
    return this;
  }

  registerAll(commands: readonly CommandDefinition[]): this {
    for (const command of commands) {
      this.register(command);
    }
    return this;
  }

  /** Busca un comando por el nombre con el que llega la interacción. */
  get(name: string): CommandDefinition | undefined {
    return this.comandos.get(name);
  }

  /** Retira un comando del registro (limpieza de módulos); devuelve si existía. */
  unregister(name: string): boolean {
    return this.comandos.delete(name);
  }

  has(name: string): boolean {
    return this.comandos.has(name);
  }

  get size(): number {
    return this.comandos.size;
  }

  names(): string[] {
    return [...this.comandos.keys()];
  }

  /** Serializa los comandos para su registro vía API de Discord. */
  toJSON(): RESTPostAPIApplicationCommandsJSONBody[] {
    return [...this.comandos.values()].map((command) => command.data.toJSON() as RESTPostAPIApplicationCommandsJSONBody);
  }
}

/** Crea un registro de comandos independiente para un bot. */
export function createCommandRegistry(): CommandRegistry {
  return new CommandRegistry();
}
