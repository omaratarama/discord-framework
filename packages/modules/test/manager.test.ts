import { describe, expect, it } from 'vitest';
import { createLogger, type Logger } from '@framework/logger';
import {
  createModuleManager,
  defineModule,
  ModuleRegistrationError,
} from '@framework/modules';
import { s } from '@framework/validation';
import { capacidadesSimuladas } from './capacidades';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

function gestor() {
  return createModuleManager({ logger, botId: 'prueba', mode: 'development' });
}

describe('ModuleManager: instalación y ciclo de vida', () => {
  it('setup y start en orden de dependencias; stop en orden inverso', async () => {
    const orden: string[] = [];
    const base = defineModule({
      id: 'base',
      version: '1.0.0',
      setup: () => {
        orden.push('setup:base');
      },
      start: () => {
        orden.push('start:base');
      },
      stop: () => {
        orden.push('stop:base');
      },
    });
    const consumidor = defineModule({
      id: 'consumidor',
      version: '1.0.0',
      dependencies: [{ id: 'base' }],
      setup: () => {
        orden.push('setup:consumidor');
      },
      start: () => {
        orden.push('start:consumidor');
      },
      stop: () => {
        orden.push('stop:consumidor');
      },
    });
    const manager = gestor();
    await manager.install([{ module: base }, { module: consumidor }], capacidadesSimuladas().capacidades);
    await manager.startAll();
    await manager.stopAll();

    expect(orden).toEqual([
      'setup:base',
      'setup:consumidor',
      'start:base',
      'start:consumidor',
      'stop:consumidor',
      'stop:base',
    ]);
    expect(manager.stateOf('base')).toBe('stopped');
  });

  it('rechaza ids duplicados y reinstalación', async () => {
    const modulo = defineModule({ id: 'duplicado', version: '1.0.0' });
    const manager = gestor();
    await expect(
      manager.install([{ module: modulo }, { module: modulo }], capacidadesSimuladas().capacidades),
    ).rejects.toThrow('dos veces');

    const otro = gestor();
    await otro.install([{ module: modulo }], capacidadesSimuladas().capacidades);
    await expect(
      otro.install([{ module: modulo }], capacidadesSimuladas().capacidades),
    ).rejects.toThrow('ya están instalados');
  });

  it('configura con esquema, valores por defecto y fusión por bot', async () => {
    const configs: unknown[] = [];
    const modulo = defineModule({
      id: 'configurable',
      version: '1.0.0',
      configSchema: s.object({
        prefijo: s.string(),
        repeticiones: s.number({ min: 1, max: 5 }),
      }),
      defaultConfig: { prefijo: 'hola', repeticiones: 2 },
      setup: (contexto) => {
        configs.push(contexto.config);
      },
    });
    const manager = gestor();
    await manager.install([{ module: modulo, config: { repeticiones: 3 } }], capacidadesSimuladas().capacidades);
    expect(configs).toEqual([{ prefijo: 'hola', repeticiones: 3 }]);
  });

  it('configuración inválida impide la instalación con campo y motivo', async () => {
    const modulo = defineModule({
      id: 'configurable',
      version: '1.0.0',
      configSchema: s.object({ repeticiones: s.number({ min: 1, max: 5 }) }),
    });
    await expect(
      gestor().install([{ module: modulo, config: { repeticiones: 'muchas' } }], capacidadesSimuladas().capacidades),
    ).rejects.toThrow(ModuleRegistrationError);
    await expect(
      gestor().install([{ module: modulo, config: { repeticiones: 'muchas' } }], capacidadesSimuladas().capacidades),
    ).rejects.toThrow('repeticiones');
  });

  it('config sin esquema declarado produce error claro', async () => {
    const modulo = defineModule({ id: 'simple', version: '1.0.0' });
    await expect(
      gestor().install([{ module: modulo, config: { x: 1 } }], capacidadesSimuladas().capacidades),
    ).rejects.toThrow('no declara');
  });

  it('los módulos desactivados no registran nada', async () => {
    const registro: string[] = [];
    const activo = defineModule({ id: 'activo', version: '1.0.0', setup: () => { registro.push('activo'); } });
    const inactivo = defineModule({
      id: 'inactivo',
      version: '1.0.0',
      setup: () => {
        registro.push('inactivo');
      },
    });
    const manager = gestor();
    await manager.install(
      [{ module: activo }, { module: inactivo, enabled: false }],
      capacidadesSimuladas().capacidades,
    );
    expect(registro).toEqual(['activo']);
  });

  it('un fallo de setup revierte lo ya instalado y conserva el error original', async () => {
    const registro: string[] = [];
    const bueno = defineModule({
      id: 'bueno',
      version: '1.0.0',
      setup: () => { registro.push('setup:bueno'); },
      stop: () => { registro.push('stop:bueno'); },
    });
    const malo = defineModule({
      id: 'malo',
      version: '1.0.0',
      setup: () => {
        throw new Error('fallo deliberado de setup');
      },
    });
    const despues = defineModule({ id: 'despues', version: '1.0.0', setup: () => { registro.push('setup:despues'); } });

    await expect(
      gestor().install(
        [{ module: bueno }, { module: malo }, { module: despues }],
        capacidadesSimuladas().capacidades,
      ),
    ).rejects.toThrow('fallo deliberado de setup');
    // El bueno se revirtió (stop) y el posterior jamás se instaló.
    expect(registro).toEqual(['setup:bueno', 'stop:bueno']);
  });

  it('un fallo de start detiene los ya iniciados y propaga el original', async () => {
    const registro: string[] = [];
    const bueno = defineModule({
      id: 'bueno',
      version: '1.0.0',
      start: () => { registro.push('start:bueno'); },
      stop: () => { registro.push('stop:bueno'); },
    });
    const malo = defineModule({
      id: 'malo',
      version: '1.0.0',
      start: () => {
        throw new Error('fallo deliberado de start');
      },
    });
    const manager = gestor();
    await manager.install([{ module: bueno }, { module: malo }], capacidadesSimuladas().capacidades);
    await expect(manager.startAll()).rejects.toThrow('fallo deliberado de start');
    expect(registro).toEqual(['start:bueno', 'stop:bueno']);
  });

  it('errores de stop no ocultan el original ni impiden el resto del apagado', async () => {
    const registro: string[] = [];
    const malo = defineModule({
      id: 'malo',
      version: '1.0.0',
      stop: () => {
        throw new Error('stop fallido');
      },
    });
    const posterior = defineModule({ id: 'posterior', version: '1.0.0', stop: () => { registro.push('stop:posterior'); } });
    const manager = gestor();
    await manager.install([{ module: malo }, { module: posterior }], capacidadesSimuladas().capacidades);
    await manager.startAll();
    await expect(manager.stopAll()).rejects.toThrow('error(es)');
    expect(registro).toEqual(['stop:posterior']); // el apagado continuó pese al fallo
  });
});
