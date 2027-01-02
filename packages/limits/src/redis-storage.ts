import type { LimitsStorage } from './storage';

/**
 * Cliente Redis mínimo que este paquete necesita: solo `eval`. Cualquier
 * cliente compatible (ioredis) sirve; el prefijo por bot debe venir aplicado
 * por el cliente (keyPrefix) o por el espacio de nombres configurado.
 */
export interface RedisEvalClient {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

export interface RedisLimitsStorageOptions {
  readonly client: RedisEvalClient;
  /**
   * Espacio de nombres de las claves de límites, incluido el ámbito del bot
   * (p. ej. 'bot-principal:limits:'). El keyPrefix de ioredis NO se aplica a
   * las KEYS de EVAL, así que el prefijo del bot debe formar parte del
   * espacio de nombres para que ningún bot vea los límites de otro.
   */
  readonly namespace: string;
}

// Lua: comprobar y consumir el cooldown en un único paso atómico.
const LUA_COOLDOWN = `
local restante = redis.call('PTTL', KEYS[1])
if restante > 0 then return restante end
redis.call('SET', KEYS[1], '1', 'PX', ARGV[1])
return 0`;

// Lua: incrementar el contador y fijar su expiración al primer uso de la ventana.
const LUA_VENTANA = `
local conteo = redis.call('INCR', KEYS[1])
if conteo == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {conteo, redis.call('PTTL', KEYS[1])}`;

// Lua: recargar y consumir una ficha del cubo de forma atómica.
const LUA_CUBO = `
local estado = redis.call('HGETALL', KEYS[1])
local capacidad = tonumber(ARGV[1])
local ritmo = tonumber(ARGV[2])
local ahora = tonumber(ARGV[3])
local tokens, ultimo
if #estado == 0 then
  tokens = capacidad
  ultimo = ahora
else
  tokens = tonumber(estado[2])
  ultimo = tonumber(estado[4])
end
local transcurrido = math.max(0, ahora - ultimo)
tokens = math.min(capacidad, tokens + transcurrido * ritmo)
local permitido = 0
local espera = 0
if tokens >= 1 then
  tokens = tokens - 1
  permitido = 1
else
  espera = math.ceil((1 - tokens) / ritmo)
end
redis.call('HSET', KEYS[1], 'tokens', tokens, 'ultimo', ahora)
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return {permitido, espera, math.floor(tokens)}`;

/**
 * Almacenamiento de límites sobre Redis con scripts Lua: cada operación
 * (comprobación + consumo) es atómica en el servidor, por lo que peticiones
 * concurrentes o instancias múltiples no pueden superar los límites por
 * condiciones de carrera.
 */
export class RedisLimitsStorage implements LimitsStorage {
  private readonly prefijo: string;

  constructor(private readonly options: RedisLimitsStorageOptions) {
    this.prefijo =
      options.namespace.endsWith(':') || options.namespace === '' ? options.namespace : `${options.namespace}:`;
  }

  private clave(key: string): string {
    return `${this.prefijo}${key}`;
  }

  async consumeCooldown(key: string, durationMs: number): Promise<number> {
    const restante = (await this.options.client.eval(LUA_COOLDOWN, 1, this.clave(key), durationMs)) as number;
    return restante > 0 ? restante : 0;
  }

  async peekCooldown(key: string): Promise<number> {
    const restante = (await this.options.client.eval('return redis.call("PTTL", KEYS[1])', 1, this.clave(key))) as number;
    return restante > 0 ? restante : 0;
  }

  async clearCooldown(key: string): Promise<boolean> {
    const borradas = (await this.options.client.eval('return redis.call("DEL", KEYS[1])', 1, this.clave(key))) as number;
    return borradas === 1;
  }

  async consumeWindow(key: string, windowMs: number): Promise<{ count: number; resetMs: number }> {
    const [conteo, ttl] = (await this.options.client.eval(LUA_VENTANA, 1, this.clave(key), windowMs)) as [
      number,
      number,
    ];
    return { count: conteo, resetMs: ttl > 0 ? ttl : 0 };
  }

  async consumeToken(key: string, capacity: number, tokensPerMs: number, now: number, ttlMs: number): Promise<{ allowed: boolean; waitMs: number; tokens: number }> {
    const ttl = Math.max(1_000, ttlMs);
    const [permitido, espera, fichas] = (await this.options.client.eval(
      LUA_CUBO,
      1,
      this.clave(key),
      Math.min(capacity, Number.MAX_SAFE_INTEGER),
      tokensPerMs,
      now,
      ttl,
    )) as [number, number, number];
    return { allowed: permitido === 1, waitMs: Math.max(0, espera), tokens: Math.max(0, fichas) };
  }

  async clearExpired(): Promise<number> {
    return 0; // Redis expira las claves por TTL: no hay barrido manual que hacer.
  }

  async stop(): Promise<void> {
    // El cliente pertenece al servicio de caché del bot: aquí no se cierra nada.
  }
}

/**
 * Crea el almacenamiento de límites sobre Redis. El espacio de nombres debe
 * incluir el prefijo del bot: las claves de los scripts Lua no heredan el
 * keyPrefix de ioredis, por lo que el aislamiento entre bots depende de él.
 */
export function createRedisLimitsStorage(options: RedisLimitsStorageOptions): LimitsStorage {
  return new RedisLimitsStorage(options);
}
