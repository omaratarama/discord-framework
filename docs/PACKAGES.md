# Paquetes del framework

Todos los paquetes viven en `packages/` y forman parte del workspace. Cada uno
expone su API pública a través de su `src/index.ts`; las aplicaciones consumen
la fachada `@framework/core`, que reexporta lo necesario de los demás.

## Paquetes implementados (entregas 1 a 6)

### @framework/shared

Contratos y utilidades comunes, sin dependencias.

- `ServiceLifecycle`: interfaz `start()/stop()/health?()` que implementan todos
  los servicios (base de datos, caché, Discord) y que el núcleo orquesta.
- `HealthReport`: resultado de una comprobación de salud.
- `readEnvFile / parseEnvContent / applyEnvVars`: lectura de archivos `.env`
  (soporta BOM de Windows, comillas, comentarios, `export`) sin sobrescribir
  variables ya definidas en el proceso.
- `errorMessage`: extracción de mensajes de errores `unknown`.
- **`classifyError` / `describeError`** (entrega 6): clasificación por
  categoría (`command`, `event`, `interaction`, `module`, `database`, `cache`,
  `scheduler`, `middleware`, `infrastructure`, `unknown`), severidad y
  recuperabilidad (por acción aislada en ejecución; fatal en arranque) y
  serialización de la cadena de causas para registro estructurado.

### @framework/validation

Esquemas tipados de configuración y variables de entorno, sin dependencias.
Desde la entrega 3 incluye además la superficie `s` de **validación de datos**
(entradas no confiables): `s.string/number/boolean/enum/custom` y
`s.array/object` con objetos anidados, límites, transformaciones seguras
(`trim`, `lowercase`, `coerce` numérico), mensajes configurables, agregación de
todos los errores con rutas compuestas (`direccion.ciudad`, `etiquetas[1]`) e
inferencia de tipos completa. Los mensajes no filtran valores de entrada.

- Constructores de campos: `string()`, `url()`, `number()`, `boolean()`,
  `oneOf([...])`, `secret()`. Opciones: `optional`, `default`, `secret`,
  `min/max`, `minLength/maxLength`.
- `object({...})` construye el esquema; `validateObject` /
  `validateOrThrow` lo validan contra un origen tipo `process.env`.
- Inferencia de tipos completa: `string({ optional: true })` produce
  `string | undefined`; `{ default: 'info' }` produce `string`.
- `ConfigValidationError`: lista cada campo incorrecto con su mensaje; los
  campos marcados como `secret` **nunca** muestran su valor recibido.

### @framework/logger

Registro estructurado, sin dependencias. Ampliado en la entrega 6.

- `createLogger({ level, format, scope, sink, context?, redaction? })`, niveles
  `debug|info|warn|error`.
- Ámbitos anidados con `logger.child('database')` → `[bot:database]`.
- **Contexto estructurado** con `logger.withContext({...})`: se fusiona en cada
  línea (campo `ctx` en JSON, sufijo legible en pretty) y se propaga a los
  hijos; los módulos crean loggers propios con `module:<id>` ya incorporado.
- Formatos `pretty` (consola legible) y `json` (una línea JSON por registro).
- **Enmascarado automático de secretos** (`maskSecrets`): campos por nombre
  (`token`, `password`, `apiKey`...), URLs con credenciales
  (`postgresql://user:***@host`) y tokens opacos largos; desactivable con
  `redaction: false`.
- **Errores estructurados**: un `Error` embebido en `data` se serializa
  (nombre, mensaje, traza breve y cadena de causas) con `errorToLogData`.
- Por defecto `info`/`debug` van a stdout y `warn`/`error` a stderr.

### @framework/database

Infraestructura compartida de PostgreSQL sobre clientes Prisma generados por
cada aplicación. Dependencias: `@framework/shared`, `@framework/logger`,
`@framework/permissions`.

- `createDatabaseService({ url, schema?, logger, createClient })`: gestiona
  conexión, cierre y salud (`SELECT 1`) del cliente Prisma de la aplicación.
- **Transacciones interactivas**: `database.transaction(fn, { isolation? })`
  confirma/deshace con Prisma; el contexto transaccional se propaga
  automáticamente (`AsyncLocalStorage`), de modo que los repositorios invocados
  dentro reutilizan el mismo cliente sin conexiones adicionales.
  `database.current()` expone el cliente vigente (transacción o base).
- `RepositoryBase`: base para repositorios de aplicación con tipado fuerte
  sobre el cliente del bot; separan acceso de datos y lógica de negocio y
  participan en transacciones existentes sin acoplarse a Prisma más allá de
  sus modelos.
- `createPrismaPermissionStore({ database, logger })`: adaptador del contrato
  `PermissionStore` de `@framework/permissions` sobre los modelos
  `FrameworkRole/Assignment/UserGrant` (fragmento en `docs/MIGRATIONS.md`);
  escrituras idempotentes con ids deterministas e integración en transacciones.
- `appendSchemaToPostgresUrl`: aislamiento por esquema PostgreSQL
  (`?schema=bot`) para bases compartidas (verificado con migraciones reales).
- `assertPostgresUrl` y `describePostgresUrl`: protocolo validado y destino
  descrito sin credenciales.

### @framework/cache

Infraestructura compartida de Redis (ioredis). Dependencias: `@framework/shared`,
`@framework/logger`, `ioredis`.

- `createCacheService({ url, prefix, logger })`: conexión con límite de tiempo,
  reconexión supervisada y registrada (probada en vivo apagando y reanudando un
  servidor dedicado), cierre limpio (`quit`) y salud (`PING/PONG`).
- `prefix` obligatorio: espacio lógico por bot (`keyPrefix` de ioredis);
  verificado en pruebas con dos servicios sobre la misma instancia.
- `service.api()` (`CacheApi`): **operaciones tipadas** sin exponer ioredis:
  `getString/setString`, `getJson/setJson` (serialización segura; valores
  corruptos se tratan como ausentes), `del/exists/expire/ttl`, conjuntos
  (`sadd/smembers/srem`), `namespace(prefijo)` (espacios por módulo) y
  `cached({ key, ttl, load })` (cache-aside con single-flight por clave). La
  API nunca expone enumeración de claves (KEYS/SCAN) ni borrado por patrón:
  ninguna operación puede tocar claves de otro bot. Los fallos de Redis
  degradan (null/false) y quedan registrados sin comprometer la fuente
  persistente.
- `getClient()`: cliente ioredis para usos avanzados puntuales.

### @framework/permissions

Sistema de permisos, roles y autorización (entrega 3). Dependencias:
`@framework/shared`, `@framework/logger`.

- **Permisos propios** con identificadores `dominio.accion` (`economy.admin`,
  `moderation.ban`, ...); los nativos de Discord se integran como
  `discord.<flag>` (p. ej. `discord.Administrator`). No está limitado a los
  nativos de Discord.
- `defineRole({ id, permissions, inherits?, priority? })`: roles con permisos
  (texto o denegaciones explícitas `{ permission, allowed: false }`), herencia
  transitiva y jerarquía por prioridad. Detecta autorreferencias y ciclos al
  evaluar.
- `createMemoryPermissionProvider({ assignments })`: proveedor en memoria con
  asignaciones por usuario (roles + concesiones directas, con ámbito opcional
  por servidor). La interfaz `PermissionProvider` permite conectar cualquier
  fuente sin tocar la evaluación.
- **`createPersistentPermissionProvider({ store, logger, cache?, ttlSeconds? })`**
  (entrega 4): proveedor persistente sobre un `PermissionStore` con caché
  opcional de concesiones (invalidación por versión cuando cambian roles,
  single-flight por usuario), siembra de roles semilla (`seed`), operaciones de
  gestión (`saveRole/deleteRole/assignRole/revokeRole/grantUser/revokeUserGrant`)
  y `listRoles()` (`RoleSource`) para que el gestor cargue los roles del
  almacén al arrancar (`manager.initialize()`; si la fuente falla, se
  conservan los estáticos y queda registrado).
- El adaptador Prisma vive en `@framework/database`
  (`createPrismaPermissionStore`), respetando la dirección de dependencias:
  `permissions` es puro y la persistencia es un detalle del almacén.
- `PermissionStore`: contrato de almacenamiento (roles, asignaciones,
  concesiones/denegaciones individuales) que cualquier fuente puede
  implementar.
- `createPermissionManager({ provider, logger, botId })`: registro de roles y
  `authorize({ userId, guildId, requirements, discordPermissions? })` con
  **denegación por defecto** ante fallos del proveedor o situaciones sin
  resolver. Las decisiones (`AuthorizationDecision`) son explicables: outcome +
  traza para auditoría.
- Requisitos con operadores: `{ all: [...], any: [...] }` (AND/OR); una lista
  equivale a `all`.

### @framework/middleware

Cadena de middleware tipada (entrega 3). Dependencia: `@framework/logger`.

- `defineMiddleware({ id, priority?, execute(context, next) })`: middleware
  global (contexto base `{ logger, botId }`) o contextual (`ActionContext`
  añade `{ source, id, userId }` de la acción en curso). No llamar a `next()`
  interrumpe la cadena sin ejecutar el handler.
- `createMiddlewareChain<C>()`: orden por prioridad descendente (mayor = más
  externa) y orden de registro; rechaza duplicados por id; propaga los errores
  sin ocultarlos (cada middleware puede capturarlos); `run(context, handler)`
  devuelve si el handler llegó a ejecutarse.
- Integrado en comandos e interacciones: middleware global del bot
  (`middleware` de la definición) + específico por comando/handler (el id
  repetido no se duplica: gana el global).
- Contextos: `MiddlewareContext` base y `ActionContext` enriquecido; instancias
  por bot, sin estado global compartido.

### @framework/commands

Sistema de comandos slash (entrega 2). Dependencias: `@framework/interactions`
(reutiliza el `Responder`), `@framework/shared`, `@framework/logger`, `discord.js`.

- `defineCommand({ name, data, execute })` o, en su lugar, `subcommands`
  (`/cmd sub`) y `subcommandGroups` (`/cmd grupo sub`): valida slugs, coherencia
  `name`/builder, descripción y un único modo de ejecución. `data` admite el
  builder base, con opciones o con subcomandos (`CommandData`): un comando con
  opciones ya no exige declarar subcomandos para tipar (ampliación necesaria
  para Ralph, documentada en su informe).
- `createCommandRegistry()`: registro por bot con deduplicación por nombre,
  consulta (`get/has/names/size`) y `toJSON()` (payloads REST para Discord).
- `createCommandDispatcher({ registry, logger, botId, onUnknown? })`: resuelve
  `interaction.commandName`, enruta subcomandos/grupos, ejecuta con contexto
  tipado (`CommandContext`: `interaction`, `client`, `logger`, `respond`) y
  gestiona errores (disculpa efímera; nunca revienta el proceso).
- Prevención de ejecuciones duplicadas: interacciones ya respondidas se
  ignoran con aviso (`skipped`).

### @framework/events

Sistema de eventos de discord.js (entrega 2). Dependencias: `@framework/shared`,
`@framework/logger`, `discord.js`.

- `defineEvent({ id, name, once?, execute })` con listeners tipados sobre
  `ClientEvents`: `execute([cliente], { logger, botId })`.
- `createEventRegistry()`: deduplicación por `id` (varios listeners para un
  mismo evento con ids distintos están permitidos).
- `createEventManager({ logger, botId })`: `attach(client)` adjunta con
  `on`/`once` según la definición, `detach(client)` desregistra, y cada error
  de listener queda aislado y registrado sin afectar a los demás.

### @framework/interactions

Gestión centralizada de interacciones de componentes (entrega 2). Dependencias:
`@framework/shared`, `@framework/logger`, `discord.js`.

- **Estrategia de customId**: `buildCustomId({ namespace, name, version?, args? })`
  produce `namespace:nombre:vN[:args]` (validado, ≤100 caracteres);
  `parseCustomId` lo descompone o devuelve `null`.
- `defineButtonHandler / defineSelectHandler / defineModalHandler`: exigen
  customIds con esa estrategia (rechazo temprano de identificadores sueltos).
- `createInteractionRouter({ logger, botId, onUnknown? })`: enrutado por
  `kind:customId` con desconocidos gestionados (respuesta efímera por defecto),
  errores aislados y disculpas seguras.
- `createResponder(interaction)`: **respuestas seguras** con control de estado
  (`reply`, `deferReply`, `editReply`, `followUp`, `deferUpdate`, `update`,
  `showModal`, `ephemeralReply`): previene dobles confirmaciones, exige
  respuesta previa para ediciones y reporta operaciones no disponibles para el
  tipo de interacción. También lo consume `@framework/commands`.
  `ephemeralReply` acepta texto o `InteractionReplyOptions` (p. ej. embeds
  efímeros), siempre con `flags: MessageFlags.Ephemeral` (ampliación necesaria
  para Ralph).

### @framework/limits

Cooldowns y rate limiting por bot (entrega 6). Dependencias: `logger`,
`middleware` (para los middlewares reutilizables), `shared`.

- **Cooldowns** (`CooldownManager`): intervalo de espera tras un uso, con
  alcances `user` / `guild` / `command` / `global` (bucket compartido) /
  `custom` (clave explícita), consulta del tiempo restante (`remaining` sin
  consumir), reinicio (`reset`), limpieza de expirados y mensajes de rechazo
  con el tiempo formateado (`{tiempo}` interpolable).
- **Rate limiting** (`RateLimiter`): algoritmos **ventana fija** (contador
  INCR+PEXPIRE) y **cubo de fichas** (recarga por ritmo `limit/windowMs`,
  ráfaga configurable `burst`, tiempo de espera hasta la siguiente ficha);
  límites por usuario, servidor, acción, bucket global o clave.
- **Atomicidad real**: en memoria el cálculo es síncrono en el hilo; en Redis
  cada comprobación y consumo es un único **script Lua** (cooldown PTTL+SET,
  ventana INCR+PEXPIRE, cubo HGETALL+recarga+HSET): ni la concurrencia ni
  varias instancias pueden superar los límites por carrera.
- **Fallos del almacenamiento**: política explícita `deny` (defecto,
  fail-closed: no se concede uso ilimitado por un Redis caído) o `allow`
  (fail-open autorizado deliberadamente), configurable por sistema
  (`cooldownFailure` / `rateLimitFailure`).
- **Aislamiento**: las claves llevan el ámbito del bot (en Redis, namespace
  `<bot>:limits:`; las KEYS de EVAL no heredan el keyPrefix de ioredis).
- Integración declarativa: `cooldown` / `rateLimit` en `defineCommand` y los
  `define*Handler` (validados al definir), aplicados por el dispatcher y el
  enrutador; middlewares reutilizables (`createCooldownMiddleware`,
  `createRateLimitMiddleware`) para cualquier cadena; helpers de compuerta
  (`LimitsGate`) compartidos por comandos e interacciones sin acoplarlos.
- Orden documentado: el rate limit se evalúa **antes** que la autorización
  (protege la infraestructura, incluido el proveedor de permisos) y el
  cooldown **después** (arbitra la frecuencia de usos legítimos).

### @framework/scheduler

Tareas programadas por bot (entrega 6). Dependencias: `logger`, `shared` y
**croner 11** (mantenida activamente, sin dependencias propias, compilación
dual ESM/CJS, zonas horarias IANA con manejo de DST; es el único punto de
contacto, en `cron.ts`).

- `defineTask({ id, schedule, timezone?, once?, execute })`: intervalos,
  fechas puntuales y **expresiones cron de 5 campos**; validación al definir
  (slug, exactamente un modo, cron válido, zona IANA real vía `Intl`).
- **Zona horaria siempre explícita**: por tarea o del planificador; por defecto
  `'UTC'`, nunca la del sistema operativo. Los cambios de horario (DST) los
  resuelve croner sobre la base IANA.
- `createScheduler({ logger, botId?, timezone?, coordination?, lockTtlMs?,
  onTaskResult?, onTaskError? })`: registro con ids únicos, cancelación
  (`cancel`, `cancelByOwner` para módulos), **pausa/reanudación**, ejecución
  única (`once` o fecha), estado por tarea y ciclo de vida `ServiceLifecycle`
  (`start`/`stop` + salud).
- **Sin solapamientos por diseño**: la siguiente ejecución de una tarea se
  programa cuando termina la anterior (cadena de temporizadores). Los
  temporizadores largos se encadenan (límite ~24,8 días de Node) y `stop()`
  cancela todo y espera las ejecuciones en curso: sin temporizadores huérfanos.
- **Errores aislados**: una tarea que falla no detiene el planificador;
  llega a `onTaskError` (gestión central de errores) y `onTaskResult`
  (métricas: `ok`/`error`/`skipped`).
- **Coordinación opcional por Redis** (`RunLock` con SET NX vía Lua): con el
  mismo `runAt`, varias instancias ejecutan la tarea una sola vez dentro del
  TTL del cerrojo. **Garantías documentadas**: no hay exactly-once — con
  coordinación, a lo sumo una ejecución por corrida dentro del TTL (previene
  duplicados por reinicios); sin coordinación (o sin Redis), cada instancia
  ejecuta la suya; si el proceso está apagado durante una fecha programada,
  esa ejecución **se pierde** (no se recupera al arrancar).

### @framework/metrics

Métricas en memoria por bot (entrega 6). Sin dependencias.

- `createMetricsRegistry({ maxSeries? })`: **contadores** acumulativos,
  **gauges** de valor instantáneo y **duraciones** (histograma de cubos fijos
  con media, p50/p95/p99, min/max).
- `snapshot()` y `snapshotDePrefijo(prefijo)`: consultables desde el propio
  framework (listas para integraciones externas futuras, sin servicios
  externos).
- **Cardinalidad acotada por construcción**: nombres tipo slug con puntos,
  valores de etiqueta limitados (máx. 64, patrón slug) y **rechazo de ids
  individuales** (snowflakes de Discord, dígitos largos) como valores de
  etiqueta; límite de series (defecto 2 000) con `MetricsCardinalityError`.
- El núcleo alimenta automáticamente: `commands.executed` / `commands.duration`,
  `interactions.processed` / `interactions.duration`, `events.processed` /
  `events.duration`, `tasks.executed` / `tasks.duration`,
  `limits.rejections` (por sistema y origen) y gauges de estado
  (`services.healthy`, `scheduler.tasks`, `modules.active`) actualizados en
  cada healthcheck.

### @framework/modules

Sistema profesional de módulos, extensiones y dependencias (entrega 5).
Dependencias: **todas las capacidades** (`validation`, `logger`, `shared`,
`commands`, `events`, `interactions`, `middleware`, `permissions`, `database`,
`cache`); nadie más depende de él salvo `core`.

- `defineModule({ id, name?, version, description?, dependencies?,
  configSchema?, defaultConfig?, setup?, start?, stop? })`: definición tipada
  y validada (slug, versión `x.y.z`, rangos de dependencias correctos,
  `defaultConfig` solo con esquema, fases opcionales).
- **Dependencias**: `[{ id, version, optional? }]` con rangos semver (`*`,
  exacta, `^`, `~`, `>=`, `>`, `<=`, `<`); las opcionales ausentes se saltan
  sin error. `resolveModules(...)` calcula el **orden de inicialización**
  (DFS con detección de ciclos y camino completo en el diagnóstico), valida
  presencia y compatibilidad de versiones, y rechaza ids duplicados.
- `createModuleManager({ logger, botId, mode })`: gestor **por bot** (una
  instancia por bot, sin estado global):
  - `install(entries, capabilities)`: valida configuraciones (fusión
    `defaultConfig` + config del bot con el `configSchema`, errores con campo y
    motivo), ejecuta `setup` en orden de dependencias y, ante cualquier fallo,
    **revierte exactamente** lo ya instalado sin ocultar el error original.
  - `startAll()`: `start` en orden de dependencias; un fallo detiene los ya
    iniciados (stop inverso) y propaga el original.
  - `stopAll()`: `stop` en **orden inverso**; continúa ante errores y reporta
    cuántos ocurrieron; retira registros, servicios y contextos de cada
    módulo.
  - `stateOf(id)`: estado por módulo (`registered | installed | started |
    stopped`); `serviceCount`: servicios registrados.
- **Contexto controlado** (`ModuleContext`): el módulo solo ve `logger`
  (ámbito `module:<id>`), `config` validada, `registrations` (comandos,
  eventos, interacciones y middleware), `permissions.registerRole`,
  `services` (provide/resolve), `database`/`cache`/`discord` **solo si el
  bot los configuró** — nunca las tripas del núcleo. Desde la entrega 6:
  `tasks` (registra/cancela sus tareas con ids acotados `mod:<id>:<tarea>`,
  retiradas automáticamente al parar), `metrics` (series en
  `module.<id>.<nombre>`, sin fugas entre módulos), `limits` (cooldowns y
  rate limiting con claves acotadas al módulo) y `errors` (reporte hacia la
  gestión centralizada con su identificación).
- **Registro de servicios** (`ServiceRegistry`): `provide(serviceId,
  factory)` crea singletons diferidos por módulo; `resolve(serviceId)`
  exige que el consumidor haya **declarado la dependencia** del proveedor
  (autorización por dependencia declarada, no por confianza); duplicados y
  desconocidos se rechazan con errores específicos (`ServiceAccessError`,
  `ServiceNotFoundError`).
- **Habilitación por bot**: `ModuleEntry { module, config?, enabled? }` en
  `defineBot`; un módulo con `enabled: false` no se resuelve ni ejecuta nada
  (no registra ni un listener), y cada bot fusiona su propia configuración
  validada sin fugas entre bots.
- Errores específicos: `ModuleRegistrationError`,
  `ModuleDependencyError` (dependencias faltantes/incompatibles/ciclos),
  `ModuleLifecycleError` (fases fallidas, con `cause`),
  `ServiceNotFoundError`, `ServiceAccessError`.

### @framework/core

Núcleo y fachada pública del framework. Dependencias: los diez paquetes
anteriores y `discord.js`.

- `createBot(definition, options?)`: valida el entorno con el esquema tipado
  (lanza `ConfigValidationError` con detalles y secretos enmascarados), crea
  el logger y devuelve una `BotInstance`.
- `defineBot({ ... })`: registra la definición conservando la inferencia
  completa de tipos.
- `runBot(definition, { appDir, mode })`: carga el `.env` de la aplicación,
  crea el bot y gestiona servicio (`serve`) o comprobación (`check`).
- `commonBotEnvFields()`: campos comunes (`DISCORD_TOKEN`, `DATABASE_URL`,
  `DATABASE_SCHEMA`, `REDIS_URL`, `LOG_LEVEL`, `NODE_ENV`) extendibles por app.
- **Transversales por bot** (entrega 6): registro de métricas
  (`bot.metrics.snapshot()`), gestión centralizada de errores
  (`createErrorManager` + `errorHandlers` de la definición con informe
  clasificado), límites (`limits`: almacenamiento `memory`/`redis`/`auto` y
  política fail-closed/fail-open) y planificador (`scheduler`:
  `tasks` declaradas, zona horaria, coordinación `auto|redis|none`) —
  construidos sobre los servicios ya iniciados.
- Ciclo de vida: servicios en orden de declaración, **transversales
  (métricas, errores, límites, planificador)**, componentes de Discord
  (comandos, eventos, interacciones) preparados siempre —aunque no haya token—,
  **módulos instalados e iniciados sobre los servicios** (`modules` de la
  definición, vía `ModuleHost` que adapta las capacidades del bot al contexto
  controlado), Discord al final si hay token, apagado en orden inverso
  (Discord → módulos → planificador y límites → servicios), rollback si un
  servicio o módulo falla, healthcheck agregado (incluido el planificador),
  `SIGINT`/`SIGTERM` controlados.
- Cableado interno (`wiring`): al conectar Discord adjunta eventos, el
  enrutado centralizado de interacciones y sincroniza los comandos según
  `commandSync` (`global`, `guild` + `guildId` u `off` para omitir la
  sincronización por completo); el `ModuleHost` adapta las
  capacidades del bot (registros, permisos, middleware vivo, database, cache,
  discord) a lo que los módulos pueden usar.
- Reexporta la API de los demás paquetes: las apps solo dependen de `@framework/core`.

### Guild Registry (módulo de `@framework/modules`)

Registro reutilizable y configurable de los servidores en los que está cada
bot — siempre en la base de datos propia del bot (nunca central). Ralph lo
activa por defecto (`modules: [{ module: guildRegistryModule }]`).

- `guildRegistryModule`: `ModuleDefinition` con `configSchema`
  `s.object({ enabled: s.boolean() })` y `defaultConfig { enabled: true }`.
  Con `enabled: false` no registra listeners ni ejecuta escritura alguna (el
  bot funciona con normalidad). Configurable por instancia, sin variables de
  entorno.
- Eventos: `guildCreate` (alta idempotente, `botJoinedAt`, limpia
  `botLeftAt`), `guildUpdate` (actualiza solo campos conocidos: nunca pisa
  información válida con valores ausentes), `guildDelete` (marca
  `isPresent=false` + `botLeftAt`; la fila NUNCA se elimina) y
  `clientReady` (sincroniza la sesión: altas, reingresos y marcado de
  ausentes, sin borrar nada).
- `createGuildRegistryStore(database)`: almacén sobre el modelo `Guild`
  (fragmento en docs/MIGRATIONS.md) del schema del propio bot.

### User Registry (módulo de `@framework/modules`)

Registro global reutilizable de usuarios de Discord observados por un bot,
con sus pertenencias por servidor — en la base de datos propia del bot.

- `userRegistryModule`: **desactivado por defecto** (`enabled: false`);
  cada bot lo activa explícitamente en su `modules` (Ralph lo hace). Con
  `enabled: false` no registra listeners ni ejecuta escritura alguna.
- Un usuario tiene UN registro principal (`User`) aunque participe en varios
  servidores; cada (usuario, servidor) es una relación (`UserGuild`) con
  nickname, fecha de incorporación e historial: la salida marca la
  pertenencia como inactiva sin borrar nada ni tocar el registro global.
- Eventos: `guildMemberAdd`, `guildMemberRemove`, `guildMemberUpdate` y
  `userUpdate` (solo campos que cambiaron; nunca pisa valores ausentes),
  más sincronización por servidor en `clientReady`.
- `createUserRegistryStore(database)`: almacén sobre los modelos
  `User`/`UserGuild` (fragmento en docs/MIGRATIONS.md) del schema del bot.
- Convive con `guild-registry` de forma independiente (cualquier
  combinación de activación funciona; verificado en pruebas).

## Paquetes planificados (próximas entregas)

No se han creado todavía para no dejar paquetes vacíos sin propósito; su lugar
en el grafo ya está reservado (ninguno deberá depender de `core`, y `core`
podrá consumirlos):

| Paquete | Propósito previsto |
| --- | --- |
| `@framework/scheduler` | Tareas programadas sobre la infraestructura existente |
