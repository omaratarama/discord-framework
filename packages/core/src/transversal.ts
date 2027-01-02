import type { Logger } from '@framework/logger';
import type { ServiceLifecycle } from '@framework/shared';
import { BotStartupError } from './errors';
import type { BotLimitsConfig, BotSchedulerConfig } from './definition';
import { createErrorManager, ErrorManager, type BotErrorHandler } from './error-manager';
import { crearObservadores, type ObservadoresBot } from './observadores';
import { createMetricsRegistry, type MetricsRegistry } from '@framework/metrics';
import {
  createCooldownManager,
  createMemoryLimitsStorage,
  createRateLimiter,
  createRedisLimitsStorage,
  type CooldownManager,
  type LimitsStorage,
  type RedisEvalClient,
  type RateLimiter,
} from '@framework/limits';
import { createScheduler, type RunLock, type Scheduler, type TaskDefinition } from '@framework/scheduler';

/** Capabilities transversales construidas por el núcleo del bot. */
export interface Transversales {
  readonly metrics: MetricsRegistry;
  readonly errorManager: ErrorManager;
  readonly cooldowns: CooldownManager;
  readonly rateLimiter: RateLimiter;
  readonly scheduler: Scheduler;
  readonly storage: LimitsStorage;
  readonly observadores: ObservadoresBot;
}

export interface TransversalesOptions {
  readonly logger: Logger;
  readonly botId: string;
  readonly services: Readonly<Record<string, ServiceLifecycle>>;
  readonly schedulerConfig?: BotSchedulerConfig;
  readonly limitsConfig?: BotLimitsConfig;
  readonly tasks?: readonly TaskDefinition[];
  readonly errorHandlers?: readonly BotErrorHandler[];
  /** Registro de métricas ya creado por el bot (opcional; se crea si se omite). */
  readonly metrics?: MetricsRegistry;
  /** Gestor de errores ya creado por el bot (opcional; se crea si se omite). */
  readonly errorManager?: ErrorManager;
}

const LUA_CERROJO = `
local ok = redis.call('SET', KEYS[1], '1', 'EX', ARGV[1], 'NX')
if ok then return 1 else return 0 end`;

function clienteRedis(services: Readonly<Record<string, ServiceLifecycle>>): RedisEvalClient | undefined {
  const cache = services['cache'];
  if (cache === undefined || typeof (cache as { getClient?: unknown }).getClient !== 'function') {
    return undefined;
  }
  return (cache as unknown as { getClient(): RedisEvalClient }).getClient();
}

/**
 * Construye los sistemas transversales del bot (métricas, gestión de
 * errores, límites y planificador) a partir de los servicios ya iniciados:
 * el almacenamiento de límites y la coordinación del planificador usan Redis
 * cuando el bot tiene servicio de caché, o memoria/ausencia si no.
 */
export function crearTransversales(options: TransversalesOptions): Transversales {
  const redis = clienteRedis(options.services);
  const metrics = options.metrics ?? createMetricsRegistry();
  const errorManager =
    options.errorManager ??
    createErrorManager({
      logger: options.logger,
      ...(options.errorHandlers !== undefined && options.errorHandlers.length > 0
        ? { handlers: options.errorHandlers }
        : {}),
    });
  const observadores = crearObservadores({ metrics, errorManager, botId: options.botId });
  const cerrojo = crearCerrojo(options.schedulerConfig, redis, options.logger);

  const storage = crearAlmacen(options.limitsConfig, redis, options.botId, options.logger);
  const cooldowns = createCooldownManager({
    storage,
    logger: options.logger,
    onStorageFailure: options.limitsConfig?.cooldownFailure,
  });
  const rateLimiter = createRateLimiter({
    storage,
    logger: options.logger,
    onStorageFailure: options.limitsConfig?.rateLimitFailure,
  });

  const scheduler = createScheduler({
    logger: options.logger.child('scheduler'),
    botId: options.botId,
    timezone: options.schedulerConfig?.timezone,
    ...(cerrojo !== undefined ? { coordination: cerrojo } : {}),
    lockTtlMs: options.schedulerConfig?.lockTtlMs,
    onTaskResult: observadores.onTaskResult,
    onTaskError: observadores.onTaskError,
  });
  for (const tarea of options.tasks ?? []) {
    scheduler.register(tarea, 'bot');
  }
  return { metrics, errorManager, cooldowns, rateLimiter, scheduler, storage, observadores };
}

function crearAlmacen(
  config: BotLimitsConfig | undefined,
  redis: RedisEvalClient | undefined,
  botId: string,
  logger: Logger,
): LimitsStorage {
  const modo = config?.storage ?? 'auto';
  if (modo === 'redis' && redis === undefined) {
    throw new BotStartupError(
      "La configuración de límites exige almacenamiento 'redis' pero el bot no inició un servicio de caché.",
    );
  }
  if (modo !== 'memory' && redis !== undefined) {
    // Las KEYS de los scripts Lua no heredan el keyPrefix de ioredis: el
    // espacio de nombres debe incluir el prefijo del bot.
    logger.debug('Límites sobre Redis (namespace propio del bot).');
    return createRedisLimitsStorage({ client: redis, namespace: `${botId}:limits` });
  }
  return createMemoryLimitsStorage({ namespace: `${botId}:limits` });
}

function crearCerrojo(
  config: BotSchedulerConfig | undefined,
  redis: RedisEvalClient | undefined,
  logger: Logger,
): RunLock | undefined {
  const modo = config?.coordination ?? 'auto';
  if (modo === 'none') {
    return undefined;
  }
  if (redis === undefined) {
    if (modo === 'redis') {
      throw new BotStartupError(
        "La coordinación del planificador es 'redis' pero el bot no inició un servicio de caché.",
      );
    }
    logger.debug('Planificador sin coordinación distribuida (sin Redis): asume instancia única.');
    return undefined;
  }
  const client = redis;
  return {
    tryAcquire: async (key: string, ttlMs: number): Promise<boolean> => {
      const segundos = Math.max(1, Math.ceil(ttlMs / 1000));
      const adquirido = (await client.eval(LUA_CERROJO, 1, key, segundos)) as number;
      return adquirido === 1;
    },
  };
}
