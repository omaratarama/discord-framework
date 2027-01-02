import { describe, expect, it } from 'vitest';
import { SlashCommandBuilder } from 'discord.js';
import {
  CommandRegistrationError,
  createCommandRegistry,
  defineCommand,
} from '@framework/commands';

const builder = (name = 'ping', description = 'Comprueba la latencia'): SlashCommandBuilder =>
  new SlashCommandBuilder().setName(name).setDescription(description);

/** Builder con subcomandos: el encadenamiento devuelve SlashCommandSubcommandsOnlyBuilder. */
const subcommandBuilder = () =>
  new SlashCommandBuilder()
    .setName('config')
    .setDescription('Configuración')
    .addSubcommand((sub) => sub.setName('ver').setDescription('Ver la configuración'));

describe('defineCommand: validación estructural', () => {
  it('acepta una definición válida con execute', () => {
    const comando = defineCommand({
      name: 'ping',
      data: builder(),
      execute: () => undefined,
    });
    expect(comando.name).toBe('ping');
  });

  it('acepta una definición por subcomandos', () => {
    const comando = defineCommand({
      name: 'config',
      data: subcommandBuilder(),
      subcommands: { ver: () => undefined },
    });
    expect(comando.subcommands?.['ver']).toBeDefined();
  });

  it('rechaza nombres que no son slugs', () => {
    // El builder se construye con un nombre válido para discord.js; el check
    // de slug del framework recae sobre el campo `name` de la definición.
    expect(() => defineCommand({ name: 'Mal', data: builder('mal'), execute: () => undefined })).toThrow(
      CommandRegistrationError,
    );
    expect(() =>
      defineCommand({ name: '_guion_bajo', data: builder('_guion_bajo'), execute: () => undefined }),
    ).toThrow(CommandRegistrationError);
  });

  it('rechaza desajuste entre name y el nombre del builder', () => {
    expect(() => defineCommand({ name: 'ping', data: builder('otro'), execute: () => undefined })).toThrow(
      'no coincide',
    );
  });

  it('exige descripción', () => {
    const sinDescripcion = new SlashCommandBuilder().setName('ping');
    expect(() => defineCommand({ name: 'ping', data: sinDescripcion, execute: () => undefined })).toThrow(
      'descripción',
    );
  });

  it('rechaza declarar execute y subcomandos a la vez', () => {
    expect(() =>
      defineCommand({
        name: 'config',
        data: subcommandBuilder(),
        execute: () => undefined,
        subcommands: { ver: () => undefined },
      }),
    ).toThrow('solo un modo');
  });

  it('exige execute o subcomandos', () => {
    expect(() => defineCommand({ name: 'config', data: subcommandBuilder() })).toThrow('al menos un subcomando');
  });

  it('valida slugs de subcomandos y grupos', () => {
    expect(() =>
      defineCommand({ name: 'config', data: subcommandBuilder(), subcommands: { Mal: () => undefined } }),
    ).toThrow('subcomando');
    expect(() =>
      defineCommand({ name: 'config', data: subcommandBuilder(), subcommandGroups: { admin: {} } }),
    ).toThrow('al menos un subcomando');
  });
});

describe('CommandRegistry', () => {
  it('registra, consulta y lista comandos', () => {
    const registro = createCommandRegistry();
    const ping = defineCommand({ name: 'ping', data: builder(), execute: () => undefined });
    registro.register(ping);
    expect(registro.has('ping')).toBe(true);
    expect(registro.get('ping')).toBe(ping);
    expect(registro.size).toBe(1);
    expect(registro.names()).toEqual(['ping']);
    expect(registro.get('inexistente')).toBeUndefined();
  });

  it('rechaza duplicados por nombre', () => {
    const registro = createCommandRegistry();
    registro.register(defineCommand({ name: 'ping', data: builder(), execute: () => undefined }));
    expect(() =>
      registro.register(defineCommand({ name: 'ping', data: builder(), execute: () => undefined })),
    ).toThrow(CommandRegistrationError);
  });

  it('serializa los comandos para el registro ante Discord', () => {
    const registro = createCommandRegistry();
    registro.register(defineCommand({ name: 'ping', data: builder(), execute: () => undefined }));
    const payloads = registro.toJSON();
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({ name: 'ping', description: 'Comprueba la latencia' });
  });

  it('serializa comandos con subcomandos', () => {
    const registro = createCommandRegistry();
    registro.register(
      defineCommand({
        name: 'config',
        data: subcommandBuilder(),
        subcommands: { ver: () => undefined },
      }),
    );
    const payload = registro.toJSON()[0] as { options: { name: string }[] };
    expect(payload.options?.[0]?.name).toBe('ver');
  });
});
