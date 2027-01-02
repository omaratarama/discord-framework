# Hoja de ruta del proyecto

El proyecto se construye en **8 entregas**. El **desarrollo inicial está
completo** (versión 0.1.0); las entregas definieron los cimientos, los
comandos y eventos, los permisos, la persistencia, los módulos, los
transversales y la auditoría final (ver `docs/ARCHITECTURE.md` para las
reglas vigentes y `docs/RELEASE-CHECKLIST.md` para la verificación).

## Entrega 1 — Fundación (completada)

- Monorepo npm Workspaces con apps/packages separados.
- Framework: `core` (API pública `createBot`/`runBot`), `validation`,
  `logger`, `database` (PostgreSQL+Prisma), `cache` (Redis), `shared`.
- Bots reales y de ejemplo (hoy: `ralph-bot`) independientes, con
  `.env`, esquema Prisma y migraciones por aplicación.
- `npm start` centralizado, modo local sin token, apagado controlado y
  `npm run check` con informe de salud.
- Pruebas Vitest (incluidas en vivo con PostgreSQL/Redis cuando están
  disponibles) y documentación completa.

## Entrega 2 — Comandos, eventos e interacciones (completada)

- `@framework/commands`: `defineCommand` (subcomandos y grupos), registro
  por bot, dispatcher con contexto tipado, gestión de errores y prevención de
  ejecuciones duplicadas.
- `@framework/events`: listeners tipados sobre `ClientEvents`, registro con
  dedup por id, `once`, attach/detach controlado y errores aislados.
- `@framework/interactions`: enrutador central de botones, menús y modales,
  estrategia de customId con namespace y versionado, `Responder` de respuestas
  seguras (sin dobles confirmaciones ni ediciones sin respuesta previa) y
  gestión de desconocidos/expiradas.
- Integración en `core` (`commands`/`events`/`interactionHandlers`/
  `commandSync` en `defineBot`) con cableado al cliente y sincronización de
  comandos (global o por servidor).
- Ambos bots consumen los tres paquetes; aislamiento entre bots verificado
  en pruebas.

## Entrega 3 — Permisos, autorización, validación y middleware (completada)

- `@framework/permissions`: permisos propios (`dominio.accion`) y nativos de
  Discord (`discord.<flag>`), roles con herencia y jerarquía, proveedores
  desacoplados (en memoria hoy, repositorios mañana), evaluación con
  AND/OR, denegaciones explícitas, denegación por defecto y decisiones
  explicables para auditoría.
- `@framework/middleware`: cadena tipada con prioridades, continuación e
  interrupción, contexto compartido (`MiddlewareContext`/`ActionContext`) y
  aislamiento por bot.
- Integración en comandos e interacciones: `permissions`/`policy`/
  `middleware`/`denialMessage` por definición + `permissions` (fábrica con
  contexto) y `middleware` global en `defineBot`.
- Validación avanzada de datos en `@framework/validation` (superficie `s`)
  con inferencia, rutas compuestas y mensajes sin filtrar valores.

## Entrega 4 — Persistencia avanzada (completada)

- Transacciones interactivas con aislamiento y propagación automática de
  contexto (AsyncLocalStorage) + `RepositoryBase` para repositorios tipados.
- `CacheApi` tipada sobre Redis: serialización segura, TTL, conjuntos,
  namespaces por módulo, cache-aside con single-flight y degradación ante
  fallos (probada con servidor dedicado apagado y reanudado).
- Proveedor persistente de permisos (`PersistentPermissionProvider` +
  `PrismaPermissionStore`) con caché invalidable por versión, siembra de
  roles y compatibilidad total con el evaluador existente.
- Migraciones reales por bot con los modelos de permisos; aislamiento por
  esquema en base compartida verificado con migraciones y datos reales.

## Entrega 5 — Sistema de módulos, extensiones y dependencias (completada)

- `@framework/modules`: `defineModule` con versionado semver, dependencias
  obligatorias y opcionales con rangos (`*`, exacta, `^`, `~`, comparaciones),
  `configSchema` validado por bot y fases de vida `setup/start/stop`.
- Resolvedor de dependencias: orden de inicialización, stop en orden inverso,
  detección de ciclos con camino, módulos faltantes o incompatibles y
  diagnóstico claro; arrancadas inconsistentes imposibles (fallo → reversión
  exacta sin ocultar el error original).
- Registro de servicios tipado con singletons diferidos y autorización por
  dependencia declarada (un consumidor solo resuelve servicios de módulos
  que declaró; duplicados y desconocidos se rechazan).
- Contexto controlado por módulo (logger, config validada, registros,
  permisos, servicios, database/cache/discord solo si el bot los tiene):
  sin exponer las tripas del núcleo.
- Integración en `defineBot` (`modules: [{ module, config?, enabled? }]`)
  sin convertir `core` en un monolito: `ModuleHost` adapta las capacidades
  reales del bot a cada módulo; los módulos desactivados no registran nada.
- Módulos de demostración en ambos bots: `example-hello` (config validada +
  comando), `example-events` (listener), `example-services` (proveedor de
  servicio) y `example-consumer` (dependencia + consumo del servicio).

## Entrega 6 — Cooldowns, rate limiting, scheduler, logging y errores (completada)

- `@framework/limits`: cooldowns (por usuario, servidor, comando, bucket
  global o clave) y rate limiting (ventana fija y cubo de fichas) con
  almacenamiento en memoria o Redis **atómico por scripts Lua**; política
  explícita ante fallos del almacenamiento (deny por defecto).
- `@framework/scheduler`: tareas por intervalo, fecha y cron (croner, zonas
  IANA explícitas, DST), ejecución única, cancelación, pausa/reanudación,
  sin solapamientos por diseño, coordinación opcional por Redis y limpieza
  total al parar.
- `@framework/logger` ampliado: contexto estructurado (`withContext`),
  enmascarado de secretos, errores serializados con causas.
- **Gestión centralizada de errores**: clasificación por categoría y
  severidad, recuperabilidad, registro estructurado, hooks por bot
  (`errorHandlers`) y propagación controlada sin ocultar el original.
- `@framework/metrics`: contadores, gauges y duraciones con etiquetas
  acotadas (sin ids de usuario), snapshot consultable; alimentados
  automáticamente por comandos, interacciones, eventos, tareas, límites y
  estado de servicios/módulos.
- Integración declarativa en comandos e interacciones (políticas por
  definición), middleware reutilizable y contexto de módulos con tareas,
  métricas, límites y reporte de errores.

## Entrega 7 — Integración global, resiliencia, seguridad y carga (completada)

- Revisión técnica integral: 5 defectos reales corregidos, el principal un
  **aislamiento incompleto del listener central de interacciones** (una
  interacción malformada podía escalar a `unhandledRejection` y, en modo
  serve, apagar el proceso); también observadores de eventos y ganchos de
  tareas protegidos, gauge de salud de servicios con valores reales y salud
  del planificador en el informe `check`.
- **Pruebas end-to-end** con PostgreSQL/Redis reales: flujo completo
  (arranque, servicios, transversales, despacho con permisos+middleware+
  límites, módulos con servicios, botón/menú/modal, transacción, caché,
  tarea, métricas, errores y apagado sin temporizadores residuales).
- **Aislamiento multi-bot demostrado**: dos bots simultáneos sobre Redis
  compartido (cooldowns/permisos/métricas/tareas independientes; botId en
  las claves, verificado con el cliente crudo), y dos instancias del mismo
  bot **compartiendo** cooldowns vía Redis; las dos apps reales arrancan a
  la vez con bases físicamente distintas (aislamiento de datos comprobado).
- **Carga medida** (no inventada): 200 despachos concurrentes ~5 700/s,
  rate limit concurrente exacto, 20 transacciones concurrentes × 5 filas =
  100 exactas, single-flight de cache-aside, 20 tareas sin solapamientos,
  30 ciclos attach/dispose sin fuga de listeners, 50 000 incrementos de
  métricas exactos, delta de RSS ~36 MB bajo la carga completa.
- **Resiliencia verificada**: PostgreSQL inalcanzable/cerrado con errores
  claros, Redis caído con políticas fail-closed/fail-open respetadas,
  fallo de instalación de módulos cancelando tareas y registros (sin
  residuos), apagado del planificador esperando ejecuciones en curso, y
  hooks/observadores que fallan sin derribar el proceso.
- **Auditoría de seguridad** sin hallazgos críticos: autorización
  fail-closed en todos los caminos, customIds con correspondencia exacta,
  secretos enmascarados (campos, URLs con credenciales), sin tokens en
  registros, límites atómicos sin carreras.
- Contrato documentado para los futuros módulos de negocio con Prisma
  (`docs/MIGRATIONS.md`).

## Entrega 8 — Auditoría final y preparación para release (completada)

- Auditoría arquitectónica final: 15 paquetes con responsabilidades únicas,
  grafo acíclico verificado, aislamiento por bot demostrado, contratos
  coherentes; revisión de los archivos >200 líneas con veredicto
  (cohesión real, sin divisiones artificiales).
- `engines: node>=20` en root, paquetes y apps; metadatos de publicación
  (`main`/`types`/`exports`/`files`) verificados en los 15 paquetes.
- Auditoría de seguridad final: sin secretos en versionados/ZIP, `.env`
  gitignored, ejemplos con marcadores, permisos fail-closed, enmascarado
  activo, aislamiento multi-bot probado.
- Documentación definitiva: nuevas guías GETTING_STARTED (flujo completo),
  MODULES (desarrollo de módulos), DEPLOYMENT (Windows/Ubuntu, PM2 futuro,
  pendientes de npm) y RELEASE-CHECKLIST (verificación de 0.1.0); README con
  índice completo y plan de inicio.
- Verificación final completa ejecutada: compilación, typecheck 0, suite
  387/387, `npm run check` y arranque de ambos bots con PostgreSQL 17 y
  Redis 8 reales.

## Después del desarrollo inicial

La base deja preparado el terreno para:

- **Cooldowns y rate limiting**: sobre `CacheApi` (namespaces, TTL,
  single-flight) y el prefijo por bot.
- **Scheduler**: sobre la infraestructura actual (`database` para
  persistencia, `cache` para bloqueos/estados temporales).
- **Modelos de negocio por bot** (economía, XP, niveles, etc. cuando
  corresponda): como módulos con sus propios modelos Prisma y migraciones,
  usando el contexto controlado y los repositorios existentes.
- **Módulos de negocio** (economía, XP, reputación, tienda, inventario,
  moderación): con el contrato de `docs/MODULES.md` y
  `docs/MIGRATIONS.md` — reutilizables, sin lógica copiada entre bots,
  datos globales por usuario del despliegue cuando corresponda.
- **Dashboard y API**: apps adicionales en `apps/` reutilizando los paquetes;
  los bots no dependen de ellas (estructura ya reservada).
- **PM2** para el despliegue simultáneo en Ubuntu (futuro, opcional;
  `npm start` sigue siendo independiente — ver `docs/DEPLOYMENT.md`).
- **Publicación npm** de los paquetes (pendientes documentados en
  `docs/DEPLOYMENT.md`).

## Cómo se incorporan el dashboard y la API

1. Crear `apps/dashboard` y `apps/api` como workspaces reales (añadirlos al
   globo de workspaces, p. ej. `apps/*`).
2. Consumir `@framework/database`, `@framework/cache`, `@framework/logger`,
   `@framework/validation`, `@framework/shared` para operar sobre la misma
   infraestructura que los bots (multi-bot, autenticación, configuración,
   módulos, estadísticas, logs, gestión de servidores).
3. La API actúa como capa de administración; el dashboard la consume.
4. Regla invariante: **ningún bot ni paquete del framework dependerá del
   dashboard o de la API**. El framework funciona aunque la web nunca se
   construya.

## Compatibilidad hacia adelante

- La API pública (`createBot`, `defineBot`, `runBot`, constructores de
  esquemas, servicios con `ServiceLifecycle`) evoluciona de forma aditiva.
- Los paquetes existentes no se reconstruyen: las siguientes entregas añaden
  paquetes o amplían los actuales sin romper sus contratos.
