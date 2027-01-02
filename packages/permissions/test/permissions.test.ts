import { describe, expect, it } from 'vitest';
import {
  createMemoryPermissionProvider,
  createPermissionManager,
  defineRole,
  PermissionRegistrationError,
  type PermissionGrant,
  type PermissionProvider,
} from '@framework/permissions';
import { createLogger, type Logger } from '@framework/logger';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

function gestorCon(provider: PermissionProvider, roles: ReturnType<typeof defineRole>[]) {
  const manager = createPermissionManager({ provider, logger, botId: 'prueba' });
  manager.registerRoles(roles);
  return manager;
}

describe('defineRole: validación', () => {
  it('acepta permisos como texto y como denegaciones explícitas', () => {
    const rol = defineRole({
      id: 'moderator',
      permissions: ['moderation.ban', { permission: 'moderation.kick', allowed: false }],
      inherits: ['helper'],
      priority: 10,
    });
    expect(rol.permissions[0]).toEqual({ permission: 'moderation.ban', allowed: true });
    expect(rol.permissions[1]).toEqual({ permission: 'moderation.kick', allowed: false });
    expect(rol.inherits).toEqual(['helper']);
    expect(rol.priority).toBe(10);
  });

  it('rechaza ids y permisos con formato inválido', () => {
    expect(() => defineRole({ id: 'Mal', permissions: ['a.b'] })).toThrow(PermissionRegistrationError);
    expect(() => defineRole({ id: 'rol', permissions: ['sinpunto'] })).toThrow('dominio.accion');
    expect(() => defineRole({ id: 'rol', permissions: ['a.b'], priority: 1.5 })).toThrow('entero');
  });

  it('rechaza autorreferencias y roles vacíos', () => {
    expect(() => defineRole({ id: 'rol', permissions: ['a.b'], inherits: ['rol'] })).toThrow('sí mismo');
    expect(() => defineRole({ id: 'rol', permissions: [] })).toThrow('heredados');
  });
});

describe('evaluación de permisos', () => {
  it('concede permisos directos del usuario', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', grants: [{ permission: 'economy.balance', allowed: true }] }],
    });
    const manager = gestorCon(provider, []);
    const decision = await manager.check('ana', null, 'economy.balance');
    expect(decision.allowed).toBe(true);
    expect(decision.outcome).toBe('granted');
    expect(decision.trace.join(' ')).toContain('directamente al usuario');
  });

  it('concede permisos por rol asignado', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['moderator'] }],
    });
    const manager = gestorCon(provider, [
      defineRole({ id: 'moderator', permissions: ['moderation.ban', 'moderation.kick'] }),
    ]);
    expect((await manager.check('ana', null, 'moderation.ban')).allowed).toBe(true);
    expect((await manager.check('ana', null, 'moderation.kick')).allowed).toBe(true);
  });

  it('hereda permisos de roles padres (transitivo)', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['moderator'] }],
    });
    const manager = gestorCon(provider, [
      defineRole({ id: 'base', permissions: ['economy.balance'] }),
      defineRole({ id: 'helper', permissions: ['moderation.kick'], inherits: ['base'] }),
      defineRole({ id: 'moderator', permissions: ['moderation.ban'], inherits: ['helper'] }),
    ]);
    expect((await manager.check('ana', null, 'economy.balance')).allowed).toBe(true);
    expect((await manager.check('ana', null, 'moderation.kick')).allowed).toBe(true);
    expect((await manager.check('ana', null, 'moderation.ban')).allowed).toBe(true);
  });

  it('los permisos propios del rol redefinen los heredados', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['hijo'] }],
    });
    const manager = gestorCon(provider, [
      defineRole({ id: 'padre', permissions: [{ permission: 'economy.admin', allowed: true }] }),
      defineRole({ id: 'hijo', permissions: [{ permission: 'economy.admin', allowed: false }], inherits: ['padre'] }),
    ]);
    const decision = await manager.check('ana', null, 'economy.admin');
    expect(decision.allowed).toBe(false);
    expect(decision.trace.join(' ')).toContain('denegado por el rol');
  });

  it('detecta herencia circular al evaluar', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['a'] }],
    });
    const manager = gestorCon(provider, [
      defineRole({ id: 'a', permissions: ['x.y'], inherits: ['b'] }),
      defineRole({ id: 'b', permissions: ['x.y'], inherits: ['a'] }),
    ]);
    const decision = await manager.check('ana', null, 'x.y');
    expect(decision.allowed).toBe(false);
    expect(decision.outcome).toBe('provider-error');
  });

  it('AND: exige todos los permisos de all', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['mod'] }],
    });
    const manager = gestorCon(provider, [
      defineRole({ id: 'mod', permissions: ['moderation.ban'] }),
    ]);
    const decision = await manager.authorize({
      userId: 'ana',
      guildId: null,
      requirements: { all: ['moderation.ban', 'moderation.kick'] },
    });
    expect(decision.allowed).toBe(false);
    expect(decision.outcome).toBe('requirement-not-met');
    expect(decision.deniedPermissions).toEqual(['moderation.kick']);
  });

  it('OR: basta con uno de any', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['mod'] }],
    });
    const manager = gestorCon(provider, [defineRole({ id: 'mod', permissions: ['moderation.ban'] })]);
    const decision = await manager.authorize({
      userId: 'ana',
      guildId: null,
      requirements: { any: ['moderation.ban', 'moderation.kick'] },
    });
    expect(decision.allowed).toBe(true);
  });

  it('la denegación explícita del usuario prevalece sobre el rol', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [
        {
          userId: 'ana',
          roles: ['mod'],
          grants: [{ permission: 'moderation.ban', allowed: false }],
        },
      ],
    });
    const manager = gestorCon(provider, [defineRole({ id: 'mod', permissions: ['moderation.ban'] })]);
    const decision = await manager.check('ana', null, 'moderation.ban');
    expect(decision.allowed).toBe(false);
    expect(decision.trace.join(' ')).toContain('denegación directa');
  });

  it('la denegación y la concesión directas simultáneas denegan', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [
        {
          userId: 'ana',
          grants: [
            { permission: 'economy.admin', allowed: true },
            { permission: 'economy.admin', allowed: false },
          ],
        },
      ],
    });
    const manager = gestorCon(provider, []);
    expect((await manager.check('ana', null, 'economy.admin')).allowed).toBe(false);
  });

  it('la jerarquía de prioridades resuelve conflictos entre roles', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['basico', 'senior'] }],
    });
    const manager = gestorCon(provider, [
      defineRole({ id: 'basico', permissions: [{ permission: 'economy.admin', allowed: false }] }),
      defineRole({ id: 'senior', permissions: ['economy.admin'], priority: 50 }),
    ]);
    expect((await manager.check('ana', null, 'economy.admin')).allowed).toBe(true);
  });

  it('a igual prioridad, la denegación prevalece (política segura)', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['uno', 'dos'] }],
    });
    const manager = gestorCon(provider, [
      defineRole({ id: 'uno', permissions: ['economy.admin'] }),
      defineRole({ id: 'dos', permissions: [{ permission: 'economy.admin', allowed: false }] }),
    ]);
    expect((await manager.check('ana', null, 'economy.admin')).allowed).toBe(false);
  });

  it('deniega por defecto sin concesión alguna', async () => {
    const manager = gestorCon(createMemoryPermissionProvider({ assignments: [] }), []);
    const decision = await manager.check('desconocido', null, 'economy.balance');
    expect(decision.allowed).toBe(false);
    expect(decision.trace.join(' ')).toContain('denegado por defecto');
  });

  it('permisos nativos de Discord participan como concesiones', async () => {
    const manager = gestorCon(createMemoryPermissionProvider({ assignments: [] }), []);
    const decision = await manager.authorize({
      userId: 'ana',
      guildId: 'g1',
      requirements: { all: ['discord.Administrator'] },
      discordPermissions: ['Administrator'],
    });
    expect(decision.allowed).toBe(true);
    expect(decision.trace.join(' ')).toContain('Discord nativo');
  });

  it('una denegación directa puede bloquear un permiso nativo', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', grants: [{ permission: 'discord.BanMembers', allowed: false }] }],
    });
    const manager = gestorCon(provider, []);
    const decision = await manager.authorize({
      userId: 'ana',
      guildId: 'g1',
      requirements: { all: ['discord.BanMembers'] },
      discordPermissions: ['BanMembers'],
    });
    expect(decision.allowed).toBe(false);
  });
});

describe('fallos del proveedor', () => {
  it('deniega cuando el proveedor lanza', async () => {
    const roto: PermissionProvider = {
      getGrants: async (): Promise<readonly PermissionGrant[]> => {
        throw new Error('base de datos caída');
      },
    };
    const manager = gestorCon(roto, []);
    const decision = await manager.check('ana', null, 'economy.balance');
    expect(decision.allowed).toBe(false);
    expect(decision.outcome).toBe('provider-error');
    expect(decision.trace.join(' ')).toContain('base de datos caída');
  });

  it('deniega roles no registrados sin romperse', async () => {
    const provider = createMemoryPermissionProvider({
      assignments: [{ userId: 'ana', roles: ['fantasma'] }],
    });
    const manager = gestorCon(provider, []);
    const decision = await manager.check('ana', null, 'economy.balance');
    expect(decision.allowed).toBe(false);
    expect(decision.outcome).toBe('requirement-not-met');
  });
});

describe('aislamiento entre bots', () => {
  it('gestores independientes no comparten roles ni asignaciones', async () => {
    const roles = [defineRole({ id: 'admin', permissions: ['economy.admin'] })];
    const gestorA = createPermissionManager({
      provider: createMemoryPermissionProvider({ assignments: [{ userId: 'ana', roles: ['admin'] }] }),
      logger,
      botId: 'a',
    });
    gestorA.registerRoles(roles);
    const gestorB = createPermissionManager({
      provider: createMemoryPermissionProvider({ assignments: [] }),
      logger,
      botId: 'b',
    });
    gestorB.registerRoles(roles);

    expect((await gestorA.check('ana', null, 'economy.admin')).allowed).toBe(true);
    expect((await gestorB.check('ana', null, 'economy.admin')).allowed).toBe(false);
    expect(gestorA.roleCount).toBe(1);
  });

  it('las asignaciones con guildId solo aplican a su servidor', async () => {
    const manager = gestorCon(
      createMemoryPermissionProvider({
        assignments: [{ userId: 'ana', roles: ['admin'], guildId: 'g1' }],
      }),
      [defineRole({ id: 'admin', permissions: ['economy.admin'] })],
    );
    expect((await manager.check('ana', 'g1', 'economy.admin')).allowed).toBe(true);
    expect((await manager.check('ana', 'g2', 'economy.admin')).allowed).toBe(false);
  });
});
