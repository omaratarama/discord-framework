export { defineCommand } from './define';
export { CommandRegistrationError, UnknownSubcommandError } from './errors';
export { CommandRegistry, createCommandRegistry } from './registry';
export { createCommandDispatcher, CommandDispatcher } from './dispatcher';
export type { CommandDispatcherOptions, CommandResult, DispatchObservation } from './dispatcher';
export type { LimitsGate } from '@framework/limits';
export type {
  CommandContext,
  CommandData,
  CommandDefinition,
  CommandExecutor,
  CommandPolicy,
  SubcommandGroupMap,
  SubcommandMap,
} from './types';
