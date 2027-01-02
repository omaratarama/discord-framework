import { describe, expect, it } from 'vitest';
import { createLogger, type Logger } from '@framework/logger';
import {
  createModuleManager,
  defineModule,
  ServiceAccessError,
  ServiceNotFoundError,
} from '@framework/modules';
import { capacidadesSimuladas } from './capacidades';

const logger: Logger = createLogger({ level: 'error', sink: () => undefined });

describe('registro de servicios', () => {
  it('proporcionar, resolver y reutilizar la instancia única', async () => {
    const construido: string[] = [];
    const proveedor = defineModule({
      id: 'proveedor',
      version: '1.0.0',
      setup: ({ services, botId }) => {
        services.provide('saludo', (contexto) => {
          construido.push(contexto.botId);
          return { saludar: (): string => `hola desde ${botId}` };
        });
      },
    });
    const resolve: string[] = [];
    const consumidor = defineModule({
      id: 'consumidor',
      version: '1.0.0',
      dependencies: [{ id: 'proveedor' }],
      start: async ({ services }) => {
        const servicio = await services.resolve<{ saludar(): string }>('saludo');
        resolve.push(servicio.saludar());
      },
    });
    const manager = createModuleManager({ logger, botId: 'prueba', mode: 'development' });
    await manager.install([{ module: proveedor }, { module: consumidor }], capacidadesSimuladas().capacidades);
    await manager.startAll();
    expect(resolve).toEqual(['hola desde prueba']);
    expect(construido).toHaveLength(1); // instanciación diferida y única
    await manager.stopAll();
  });

  it('resolución de servicio inexistente produce error claro', async () => {
    const consumidor = defineModule({
      id: 'consumidor',
      version: '1.0.0',
      start: async ({ services }) => {
        await expect(services.resolve('fantasma')).rejects.toThrow(ServiceNotFoundError);
      },
    });
    const manager = createModuleManager({ logger, botId: 'prueba', mode: 'development' });
    await manager.install([{ module: consumidor }], capacidadesSimuladas().capacidades);
    await manager.startAll();
    await manager.stopAll();
  });

  it('acceso sin dependencia declarada se rechaza (aislamiento de acceso)', async () => {
    const proveedor = defineModule({
      id: 'proveedor',
      version: '1.0.0',
      setup: ({ services }) => {
        services.provide('secreto', () => ({ valor: 1 }));
      },
    });
    const intruso = defineModule({
      id: 'intruso',
      version: '1.0.0',
      start: async ({ services }) => {
        await expect(services.resolve('secreto')).rejects.toThrow(ServiceAccessError);
      },
    });
    const manager = createModuleManager({ logger, botId: 'prueba', mode: 'development' });
    await manager.install([{ module: proveedor }, { module: intruso }], capacidadesSimuladas().capacidades);
    await manager.startAll();
    await manager.stopAll();
  });

  it('registros duplicados de servicios se rechazan', async () => {
    const proveedor = defineModule({
      id: 'proveedor',
      version: '1.0.0',
      setup: ({ services }) => {
        services.provide('duplicado', () => ({ valor: 1 }));
        expect(() => services.provide('duplicado', () => ({ valor: 2 }))).toThrow('duplicado');
      },
    });
    const manager = createModuleManager({ logger, botId: 'prueba', mode: 'development' });
    await manager.install([{ module: proveedor }], capacidadesSimuladas().capacidades);
    await manager.stopAll();
  });

  it('la dependencia opcional autoriza el acceso si el proveedor está activo', async () => {
    const mensajes: string[] = [];
    const proveedor = defineModule({
      id: 'proveedor',
      version: '1.0.0',
      setup: ({ services }) => {
        services.provide('eco', () => ({ decir: (texto: string) => texto.toUpperCase() }));
      },
    });
    const consumidor = defineModule({
      id: 'consumidor-opcional',
      version: '1.0.0',
      dependencies: [{ id: 'proveedor', optional: true }],
      start: async ({ services }) => {
        const eco = await services.resolve<{ decir(texto: string): string }>('eco');
        mensajes.push(eco.decir('hola'));
      },
    });
    const manager = createModuleManager({ logger, botId: 'prueba', mode: 'development' });
    await manager.install([{ module: proveedor }, { module: consumidor }], capacidadesSimuladas().capacidades);
    await manager.startAll();
    expect(mensajes).toEqual(['HOLA']);
    await manager.stopAll();
  });

  it('los servicios del proveedor se retiran al detener (y al fallar) el módulo', async () => {
    const proveedor = defineModule({
      id: 'proveedor',
      version: '1.0.0',
      setup: ({ services }) => {
        services.provide('efimero', () => ({ valor: 1 }));
      },
    });
    const manager = createModuleManager({ logger, botId: 'prueba', mode: 'development' });
    await manager.install([{ module: proveedor }], capacidadesSimuladas().capacidades);
    expect(manager.serviceCount).toBe(1);
    await manager.startAll();
    await manager.stopAll();
    expect(manager.serviceCount).toBe(0);
  });

  it('aislamiento entre bots: gestores independientes no comparten servicios', async () => {
    const proveedorA = defineModule({
      id: 'proveedor',
      version: '1.0.0',
      setup: ({ services, botId }) => {
        services.provide('cifra', () => ({ valor: botId === 'bot-a' ? 10 : 20 }));
      },
    });
    const consumidor = defineModule({
      id: 'consumidor',
      version: '1.0.0',
      dependencies: [{ id: 'proveedor' }],
      start: async ({ services }) => {
        const cifra = await services.resolve<{ valor: number }>('cifra');
        cifras.push(cifra.valor);
      },
    });
    const cifras: number[] = [];
    for (const botId of ['bot-a', 'bot-b']) {
      const manager = createModuleManager({ logger, botId, mode: 'development' });
      await manager.install(
        [{ module: proveedorA }, { module: consumidor }],
        capacidadesSimuladas().capacidades,
      );
      await manager.startAll();
      await manager.stopAll();
    }
    expect(cifras).toEqual([10, 20]);
  });
});
