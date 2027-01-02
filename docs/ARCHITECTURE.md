# Arquitectura del framework

Documento de referencia de las decisiones arquitectónicas de la entrega 1
(fundación). Las siguientes entregas deben respetar estas reglas o motivar
explícitamente su cambio.

## Principios

1. **Separación real entre aplicaciones y paquetes.** `apps/` consume el
   framework; `packages/` lo implementa. Ninguna aplicación forma parte de la
   cadena de dependencias de otra.
2. **API pública estrecha.** Cada paquete expone en su `index.ts` solo lo que
   forma parte de su contrato. Las implementaciones internas (clases concretas,
   módulos privados) no se exportan indiscriminadamente.
3. **Ciclo de vida uniforme.** Toda pieza con arranque/parada implementa
   `ServiceLifecycle` (`@framework/shared`): `start`, `stop` y `health?` opcional.
   El núcleo orquesta servicios sin conocer sus detalles (inversión de
   dependencias).
4. **Sin dependencias circulares.** El grafo entre paquetes es un DAG
   (se comprueba en `test/structure.test.ts`).
5. **Configuración híbrida.** Estructura en `config.ts` por aplicación; secretos
   solo en `.env`; validación tipada con `@framework/validation` antes de
   iniciar nada.
6. **Honestidad de arranque.** Lo que no está disponible falla con un mensaje
   claro o se omite de forma explícita; nunca se simulan conexiones exitosas.

## Capas y grafo de dependencias

```
apps/bots/* ─────────────► @framework/core (fachada pública)
                             │
   ┌─────────┬─────────┬────┴───────┬──────────┬──────────┐
   ▼         ▼         ▼           ▼          ▼          ▼
database  cache   interactions  events   validation  permissions
   │       │         │   ▲          │       (sin deps)     │
   ▼       └──► logger ◄┼──────────┘                       │
shared ◄────────────────┼──────────────────────────────────┘
   │                    │
commands ──► interactions + permissions + middleware + logger + shared
middleware ──► logger (hoja)        permissions ──► shared + logger (hoja)
modules ──► las diez capacidades (validation, logger, shared, commands,
            events, interactions, middleware, permissions, database, cache)
            + limits, scheduler, metrics (vistas del contexto de módulos)
limits ──► logger + middleware + shared (hoja)
scheduler ──► logger + shared + croner (hoja)
metrics ──► (hoja, sin dependencias)
commands/interactions ──► ... + limits (políticas declarativas)
core ──► modules + limits + scheduler + metrics + las capacidades + discord.js
```

Reglas concretas:

- `shared` y `validation` **no dependen** de ningún paquete del framework.
- `database`, `cache`, `events` e `interactions` solo dependen de `shared` y `logger`.
- `commands` depende de `interactions` (reutiliza el `Responder` seguro de
  respuestas), además de `shared` y `logger`.
- `modules` depende de **las diez capacidades** (necesita sus tipos de
  registro para el contexto controlado) más `limits`/`scheduler`/`metrics`
  (vistas del contexto de módulos) y **nadie depende de `modules`** salvo
  `core`: sigue siendo una hoja consumidora, sin ciclos posibles.
- `limits`, `scheduler` y `metrics` son hojas: cualquiera puede consumirlas
  sin riesgo de ciclos. `commands` e `interactions` dependen de `limits`
  para validar y aplicar las políticas declarativas.
- `core` es el único que depende de todos (y de `discord.js`).
- **Nadie depende de `core`**: las aplicaciones lo consumen; los paquetes base
  jamás importan el núcleo. Esto garantiza la ausencia de ciclos (verificado en
  `test/structure.test.ts`).
- Las aplicaciones dependen solo de `@framework/core` + `@prisma/client` +
  `discord.js` (builders de comandos y componentes).

## Orquestación del arranque (`npm start`)

```
npm start (raíz)
  └─ prestart: npm run build
       └─ scripts/build.mjs
            1. prisma generate por app (si su esquema cambió)
            2. tsc -b (orden por referencias de proyecto)
            3. copia de src/generated/prisma → dist/generated/prisma
  └─ scripts/start.mjs
       1. descubre apps en apps/bots (package.json → framework.kind)
       2. selecciona app: --app / APP / prompt interactivo / primera
       3. require(dist/index.js) → main(mode)
            └─ runBot(definition, { appDir, mode })
                 1. carga app/.env (sin sobrescribir variables ya definidas)
                 2. createBot(definition):
                      - valida el entorno con el esquema tipado
                      - crea el logger (scope = id del bot)
                 3. bot.start():
                      - exige token en producción (o si discord.required)
                      - prepara los componentes de Discord (wiring): registro de
                        comandos, dispatcher, enrutador de interacciones y gestor
                        de eventos — con validación de duplicados aunque no haya
                        token (modo local)
                      - crea e inicia los servicios declarados por la app
                      - construye los transversales sobre los servicios:
                        métricas, gestión de errores, límites (Redis si hay
                        caché; memoria si no) y planificador (iniciado)
                      - instala e inicia los módulos (ModuleHost): validación de
                        config por bot, resolución de dependencias, setup/start
                        en orden; ante fallo, reversión exacta y error original
                      - si hay DISCORD_TOKEN: login + 'ready' + attach (eventos,
                        interactionCreate y sincronización de comandos) y expone
                        el cliente a los módulos (contexto discord)
                      - si no: modo local (aviso explícito, sin conexión)
                 4. modo serve: keep-alive + SIGINT/SIGTERM → stop() inverso
                    (Discord → módulos → planificador y límites → servicios)
                    modo check: health() + informe (incluye planificador) + salida 0/1
```

El apagado detiene primero Discord, después los módulos (en orden **inverso**
al de inicialización, retirando registros y servicios de cada uno) y al final
los servicios en orden **inverso** al de arranque. Si un servicio o módulo
falla durante el arranque, lo ya iniciado se **revertirá** (rollback) y el
error original se propaga con contexto.

## Estrategia PostgreSQL + Prisma

- **Infraestructura compartida** en `@framework/database`: conexión, ciclo de
  vida, healthcheck (`SELECT 1`) y gestión del cliente. No contiene modelos.
- **Cada bot genera su propio cliente Prisma** en
  `apps/bots/<bot>/src/generated/prisma` (gitignored) a partir de
  `apps/bots/<bot>/prisma/schema.prisma` con salida explícita (`output`), lo que
  evita la colisión del cliente por defecto en `node_modules` cuando hay varios
  bots.
- **Por defecto, base de datos propia por bot** (`DATABASE_URL` distinta).
- **Base de datos compartida** mediante configuración explícita y aislamiento
  seguro: `DATABASE_SCHEMA` (o `?schema=` en la URL) — el servicio añade el
  esquema PostgreSQL a la URL de conexión, de modo que cada bot vive en su
  propio schema y sus modelos no se mezclan.
- **Migraciones por aplicación**, en `apps/bots/<bot>/prisma/migrations`, y
  **nunca automáticas ni destructivas**: se ejecutan manualmente con
  `npm run db:migrate -w <bot>` (desarrollo) o `db:migrate:deploy` (despliegue).
  El arranque del bot jamás ejecuta migraciones.
- Los repositorios y modelos de negocio llegarán en próximas entregas; el
  acceso a datos se realiza sobre el cliente tipado expuesto por
  `databaseService.getClient()`, y las transacciones se usan vía
  `client.$transaction` en esa capa futura.

## Persistencia (entrega 4)

- **Transacciones**: `database.transaction(fn, { isolation? })` sobre la
  transacción interactiva de Prisma; el contexto se propaga con
  `AsyncLocalStorage`, así los repositorios (`RepositoryBase`, `current()`)
  reutilizan el cliente de la transacción sin conexiones nuevas; rollback
  automático ante error y propagación del error al llamador.
- **Repositorios**: `RepositoryBase<C>` da a las apps la base de acceso a datos
  tipada por bot; el almacén de permisos Prisma la usa como referencia real.
  No hay una abstracción genérica gigante: los repositorios de negocio usan
  las capacidades reales de Prisma con sus propios modelos.
- **Aislamiento de bases de datos**: por defecto base propia por bot;
  compartida solo con `DATABASE_SCHEMA` explícito (migraciones y datos
  verificados por esquema). `guildId` no es partición obligatoria.
- **Redis**: `CacheApi` tipada con namespaces por módulo, serialización
  segura, TTL, conjuntos y cache-aside con single-flight; sin KEYS/SCAN ni
  borrado por patrón (aislamiento entre bots por construcción). Los fallos de
  Redis degradan: la fuente persistente sigue siendo la verdad.
- **Permisos persistentes**: `PersistentPermissionProvider` sobre
  `PermissionStore` (contrato) + `PrismaPermissionStore` (adaptador en
  database). El evaluador y el gestor no se duplican ni cambian semántica:
  el proveedor solo devuelve concesiones. Caché opcional con invalidación por
  versión al cambiar roles y por usuario al cambiar asignaciones.
- **Ciclo de vida**: la fábrica de permisos corre con los servicios ya
  iniciados (reutiliza conexión y caché); `manager.initialize()` carga roles
  de la fuente (si falla: roles estáticos + error registrado); migraciones
  nunca automáticas (ver `docs/MIGRATIONS.md`).

## Transversales: límites, planificador, métricas y errores (entrega 6)

- **Cooldowns y rate limiting** (`@framework/limits`) son sistemas distintos:
  el cooldown impone un intervalo de espera tras un uso; el rate limit
  limita la frecuencia de múltiples solicitudes en una ventana. Ambos con
  alcances (usuario, servidor, acción, bucket global, clave explícita) y
  almacenamiento en memoria o Redis.
- **Atomicidad**: en Redis, comprobar y consumir es un único script Lua
  (PTTL+SET / INCR+PEXPIRE / cubo de fichas): ni solicitudes concurrentes
  ni varias instancias superan el límite por carrera. En memoria, el cálculo
  síncrono en el hilo da la misma garantía.
- **Fallos del almacenamiento**: política explícita por bot y por sistema —
  `deny` (defecto: fail-closed, nunca uso ilimitado por un Redis caído) o
  `allow` (fail-open autorizado deliberadamente). El aviso queda registrado
  con el resultado `degraded`.
- **Orden en el pipeline** (documentado): rate limit **antes** de la
  autorización (protege la infraestructura, incluido el proveedor de
  permisos) y cooldown **después** (frecuencia de usos legítimos).
- **Aislamiento**: claves con namespace del bot (`<bot>:limits:...`) — las
  KEYS de los scripts Lua no heredan el keyPrefix de ioredis, así que el
  prefijo del bot forma parte del namespace del almacenamiento.
- **Planificador** (`@framework/scheduler`): zona horaria IANA siempre
  explícita (por tarea o del bot; por defecto 'UTC', nunca la del sistema);
  cron vía croner (única dependencia añadida, justificada por mantenimiento
  activo, cero dependencias propias, dual ESM/CJS y soporte IANA/DST).
- **Sin solapamientos por diseño**: la siguiente ejecución de una tarea se
  programa al terminar la anterior. **No hay exactly-once**: con el cerrojo
  Redis opcional (SET NX con TTL, clave por tarea+runAt) a lo sumo una
  instancia ejecuta cada corrida dentro del TTL (evita duplicados por
  reinicio); sin Redis, cada instancia ejecuta la suya; una ejecución
  programada durante un apagado **se pierde** (no se recupera al arrancar).
- **Gestión centralizada de errores** (`classifyError` en `shared` +
  `ErrorManager` en core): categoría por subsistema, severidad alineada con
  el registro, recuperabilidad (errores por acción aislados en ejecución;
  fatales en arranque), registro estructurado con la cadena de causas **sin
  ocultar el original**, hooks por bot (`errorHandlers`) y respuestas a
  Discord genéricas y efímeras (nunca detalles internos).
- **Métricas** (`@framework/metrics`): etiquetas acotadas por construcción
  (slugs; ids de usuario individuales rechazados), límite de series; el
  núcleo alimenta contadores de comandos/interacciones/eventos/tareas,
  rechazos por límites y gauges de estado de servicios, planificador y
  módulos (actualizados en cada healthcheck). La snapshot es consultable
  para integraciones futuras.

## Sistema de módulos (entrega 5)

- **Un módulo es una definición reutilizable** (`defineModule`) con identidad
  (`id`, `version` semver), dependencias declaradas con rangos, `configSchema`
  validado y fases de vida (`setup/start/stop`). Los bots los activan en
  `defineBot` con `modules: [{ module, config?, enabled? }]`: la configuración
  se valida y fusiona **por bot** (sin fugas entre bots) y los desactivados
  no se resuelven ni ejecutan nada.
- **El resolvedor** produce el orden de inicialización (DFS), detecta ciclos
  con el camino completo (`a -> b -> c -> a`), valida presencia y rangos de
  versiones de las dependencias obligatorias y salta las opcionales ausentes.
  El grafo de módulos de un bot es acíclico por construcción.
- **El contexto controlado** (`ModuleContext`) es lo único que un módulo ve:
  logger con ámbito `module:<id>`, config validada, vistas de registro
  (comandos/eventos/interacciones/middleware), `permissions.registerRole`,
  servicios y, solo si el bot los configuró, `database`/`cache`/`discord`.
  No recibe las tripas del núcleo ni estado global: aislamiento por bot y
  por módulo.
- **Registro de servicios**: proveedores registran singletons diferidos; un
  consumidor solo puede resolver el servicio de un módulo **cuya dependencia
  declaró** (autorización declarativa, no confianza mutua); duplicados y
  desconocidos se rechazan con errores específicos.
- **Ciclo de vida con garantías**: `setup` en orden de dependencias, `start`
  en el mismo orden, `stop` en orden inverso. Ante fallos de setup o start se
  revierte exactamente lo instalado/iniciado (cada módulo deja de registrar
  comandos, listeners, handlers, middleware y servicios —sin residuos—) y el
  **error original nunca queda oculto** por los errores de limpieza.
- **Integración sin monolito**: `core` crea un `ModuleHost` por bot que adapta
  las capacidades reales (registros, gestor de permisos, middleware vivo
  compartido con dispatcher/enrutador, database, cache, cliente Discord) a lo
  que el contexto controla. `@framework/modules` no conoce `core`; solo
  recibe capacidades (`ModuleCapabilities`).
- Los módulos registran con los paquetes existentes (`commands`, `events`,
  `interactions`, `middleware`): **no existe un sistema paralelo** de
  registro; la huella por módulo permite retirar exactamente lo aportado.

## Permisos, autorización y middleware (entrega 3)

- `@framework/permissions` y `@framework/middleware` son hojas del grafo (como
  `shared`/`logger`): nadie creará dependencias circulares con ellos.
- El control de acceso se ejecuta **antes** del middleware y de la lógica
  protegida (nada del handler se ejecuta sin autorización, ni siquiera se
  filtra información a los middleware).
- **Reglas de precedencia y herencia de permisos** (evaluadas por permiso):
  1. Concesiones/denegaciones **directas del usuario** prevalecen sobre todo;
     denegación + concesión directas simultáneas → denegación.
  2. Permisos **nativos de Discord** (`discord.<flag>`) prevalecen sobre los
     derivados de roles; una denegación directa puede bloquearlos (política).
  3. Permisos **derivados de roles**: gana el rol con mayor `priority`; a igual
     prioridad, la denegación prevalece. Dentro de un rol, los permisos propios
     prevalecen sobre los heredados (los redefinen); la herencia es transitiva.
  4. Sin concesión que resuelva el permiso → **denegación por defecto**.
- **Política segura (fail-closed)**: fallos del proveedor, ausencia de
  autorizador en acciones protegidas y ciclos de herencia → denegación con
  registro estructurado. Sin escalada de privilegios: los requisitos se
  declaran en la definición y se evalúan sin aportar contexto adicional.
- **Aislamiento**: gestores/autorizadores son instancias por bot; los permisos
  de un bot no aparecen en otro (verificado en pruebas).
- Respuestas de denegación: efímeras, genéricas y configurables
  (`denialMessage`); nunca revelan los permisos exigidos ni los concedidos. La
  traza detallada se registra en logs, no se envía al usuario.
- **Middleware**: cadena por flujo con prioridades; el global del bot envuelve
  al específico; interrumpir la cadena (no llamar `next`) bloquea el handler
  sin error; los errores ascienden sin ocultarse.
- **Validación de datos** (`s.*` en `@framework/validation`): rutas de error
  compuestas, agregación de fallos y mensajes sin valores de entrada.

## Comandos, eventos e interacciones (entrega 2)

- Los tres paquetes son **instancias por bot** (registros, enrutadores y
  gestores propios): no existe estado global ni variable de módulo compartida,
  por lo que dos bots nunca mezclan comandos, listeners ni handlers (verificado
  en pruebas de aislamiento de los tres paquetes y del cableado).
- `core` declara en `defineBot` los rasgos del bot: `commands`, `events`,
  `interactionHandlers` y `commandSync` (`global` o `guild` + `guildId`).
- El **enrutado de interacciones** es centralizado: un único listener de
  `interactionCreate` alimenta al `CommandDispatcher` (comandos slash) y al
  `InteractionRouter` (botones, menús y modales); cada uno ignora los tipos
  que no le corresponden. Cada despacho queda **aislado con su propio
  `.catch`** (entrega 7): una interacción malformada que reviente la
  construcción del contexto queda registrada y jamás escala a una promesa
  rechazada no manejada que apague el proceso; los observadores de eventos y
  los ganchos de tareas (resultado y error) tienen la misma protección, de
  modo que un hook roto no derriba al bot.
- Las **respuestas seguras** (`Responder`) controlan el estado de la
  interacción: sin dobles confirmaciones, sin `editReply` sin respuesta previa,
  y con errores claros cuando la operación no corresponde al tipo o la
  interacción ha expirado.
- El **registro de comandos ante Discord** se ejecuta solo al conectar
  (modo con token) según `commandSync`; con registro vacío no se toca la
  aplicación remota para no borrar comandos existentes por accidente. No se
  ha probado contra la API real (sin credenciales): la lógica se verifica con
  clientes simulados y payloads serializados.

## Estrategia Redis

- Infraestructura en `@framework/cache` (ioredis): conexión con límite de
  tiempo, reconexión supervisada y registrada, cierre limpio y healthcheck
  (`PING/PONG`).
- **Espacio lógico por bot obligatorio**: `prefix` requerido en la
  configuración (p. ej. `mi-bot:`) aplicado como `keyPrefix` de ioredis;
  dos bots sobre la misma instancia de Redis nunca ven las claves del otro
  (verificado en pruebas).
- Cooldowns, sesiones, bloqueos distribuidos, rate limits y datos temporales se
  construirán sobre `cacheService.getClient()` en próximas entregas.

## Futuro dashboard y API

El repositorio reserva `apps/dashboard` y `apps/api` (con README explicativo,
sin paquetes vacíos). Cuando existan:

- Serán workspaces más (`apps/*` se añade al globo de workspaces) sin
  reorganizar el repositorio.
- Reutilizarán `@framework/database`, `@framework/cache`, `@framework/logger`,
  `@framework/validation` y `@framework/shared` para operar sobre la misma
  infraestructura que los bots.
- **Los bots no dependerán del dashboard ni de la API**: el framework y cada
  bot siguen funcionando de forma independiente aunque la web nunca se
  construya. Ningún paquete del framework actual introduce dependencias web.
- La API será la capa de comunicación entre el dashboard y los bots (ver
  `docs/ROADMAP.md`).

## Compilación y resoluciones

- TypeScript estricto (`tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`,
  `noUnusedLocals`, …) con **project references** (`tsc -b`): el orden de
  compilación sigue el grafo de dependencias.
- Módulos CommonJS; los paquetes declaran `main`, `types` y `exports` hacia
  `dist/` (preparados para una futura publicación en npm).
- Vitest resuelve los paquetes por su nombre (`@framework/core` → dist), de modo
  que las pruebas ejercitan la API pública real, no el código fuente directo.

## Evolución sin romper los bots

Las aplicaciones solo consumen la fachada `@framework/core` (funciones y tipos
públicos). Cambios internos de implementación (clases privadas, orden de
archivos, detalles de ioredis/Prisma/discord.js) no afectan a los bots: la API
pública se mantiene y evoluciona de forma aditiva.
