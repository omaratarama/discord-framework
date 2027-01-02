# Guía de configuración

Cada bot combina dos fuentes de configuración, con responsabilidades
estrictamente separadas.

## 1. `src/config.ts` — configuración estructural

Define quién es el bot y cómo se comporta; forma parte del código y se revisa
en control de versiones. Contiene:

```ts
export const botDefinition = defineBot({
  id: 'mi-bot',                    // identificador (slug): scopes, prefijos, selección
  name: 'Mi Bot',                  // nombre legible
  description: '...',
  envSchema,                      // esquema tipado de variables (ver abajo)
  intents: ['Guilds'],            // intents de Discord requeridos
  commands: comandos,             // comandos slash del bot (src/commands)
  events: eventos,                // listeners de eventos (src/events)
  interactionHandlers: handlers,  // botones, menús y modales (src/interactions)
  commandSync: { scope: 'global' },  // o { scope: 'guild', guildId: '...' }
  permissions: ({ env }) => ({   // roles y proveedor de permisos del bot
    roles: [defineRole({ id: 'owner', permissions: ['bot.admin'] })],
    provider: createMemoryPermissionProvider({ assignments: [...] }),
  }),
  middleware,                     // middleware global (comandos e interacciones)
  logging: { level: 'info', format: 'pretty' },
  behavior: { prefix: '!' },      // parámetros de comportamiento (prefijo futuro)
  modules: [                      // módulos activados (ver sección 6)
    { module: holaModule, config: { interlocutor: 'mundo' } },
    { module: registroEventosModule },
  ],
  services: ({ env, logger }) => ({ ... }),  // servicios a iniciar según el entorno
  discord: { required: false },   // exigir token también fuera de producción
});
```

Los comandos y handlers declaran sus requisitos de acceso en su definición:
`permissions: ['moderation.ban']` (o `{ all, any }`), `policy` (política
personalizada) y `denialMessage` (mensaje de denegación configurable).

Con `DATABASE_URL` configurada, los bots usan el proveedor persistente
(`PersistentPermissionProvider` + almacén Prisma): los roles semilla se
almacenan en la base (siembra idempotente) y se cargan desde ella en cada
arranque; el propietario del bot principal se asigna vía `OWNER_DISCORD_ID`.
Sin base de datos, degradan al proveedor en memoria con avisos claros.

- `id` se valida (`a-z`, números y guiones): se usa como ámbito del logger y
  convención para prefijos de Redis y bases de datos.
- `services` es una fábrica que recibe `{ env, logger, mode }` ya validados y
  decide qué servicios crear (por ejemplo, solo crear `database` si hay
  `DATABASE_URL`).

## 2. `.env` — secretos y datos sensibles

Únicamente valores sensibles, nunca estructura. Se carga desde la carpeta de
cada aplicación al arrancar, **sin sobrescribir** variables ya presentes en el
proceso. Se ignora en git.

### Variables comunes (esquema compartido)

| Variable | Requerida | Secreta | Descripción |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | No (sí en producción) | Sí | Token del bot. Sin token: modo local sin Discord |
| `DATABASE_URL` | No | Sí | `postgresql://usuario:clave@host:puerto/bot_x` |
| `DATABASE_SCHEMA` | No | No | Esquema de PostgreSQL para compartir base de datos con aislamiento |
| `REDIS_URL` | No | Sí | `redis://host:puerto` |
| `LOG_LEVEL` | No (`info`) | No | `debug`, `info`, `warn`, `error` |
| `NODE_ENV` | No (`development`) | No | `development`, `production`, `test` |

Comportamiento derivado:

- `NODE_ENV=production` sin `DISCORD_TOKEN` → error de arranque (fail fast).
- Cadena vacía (`VAR=`) cuenta como valor ausente.
- `LOG_LEVEL` se puede sobrescribir en `config.ts` (`logging.level`), que
  tiene prioridad.

## 3. Validación tipada de la configuración

Cada bot declara su esquema en `src/env-schema.ts`:

```ts
import { commonBotEnvFields, object, string } from '@framework/core';

export const envSchema = object({
  ...commonBotEnvFields(),
  MI_EXTRA: string({ optional: true, minLength: 3 }),
});
```

La validación ocurre **antes** de iniciar cualquier servicio. Los errores
indican la variable exacta y el motivo:

```
Error de configuración en bot 'mi-bot':
  - Falta el valor requerido para 'MI_EXTRA'.
  - 'NODE_ENV' debe ser uno de: development, production, test (se recibió "prod").
```

Los campos marcados como secretos (`DISCORD_TOKEN`, `DATABASE_URL`,
`REDIS_URL`) muestran `(valor oculto por ser secreto)` en lugar de su valor.

## 4. Estrategias de base de datos

- **Por defecto (recomendado): base de datos propia por bot.**
  `DATABASE_URL` apunta a `bot_principal` / `bot_secundario` / …
- **Base de datos compartida, aislamiento explícito y seguro:** mismo
  `DATABASE_URL` en varios bots + `DATABASE_SCHEMA` distinto por bot (o
  `?schema=bot_x` en la URL). El framework añade el parámetro `schema` a la
  conexión, de modo que cada bot opera en su propio esquema PostgreSQL y los
  modelos nunca se mezclan.

## 5. Aislamiento en Redis

El prefijo es obligatorio en la configuración del servicio de caché
(p. ej. `prefix: 'mi-bot:'`). Se aplica como `keyPrefix` de ioredis a todas
las operaciones, por lo que dos bots sobre la misma instancia de Redis nunca
ven las claves del otro.

## 6. Configuración de módulos

Cada módulo activado en `modules: [...]` recibe **su propia configuración
validada**, fusionando `defaultConfig` del módulo con la config del bot:

```ts
modules: [
  { module: holaModule, config: { interlocutor: 'mundo' } },
  { module: registroEventosModule },
  { module: desactivableModule, enabled: false },  // no registra nada
],
```

- El módulo declara `configSchema` (`s.*` de `@framework/validation`) y,
  opcionalmente, `defaultConfig`; el bot aporta solo los valores que quiere
  sobrescribir.
- La validación ocurre antes del `setup`: un campo inválido aborta el
  arranque con el campo y el motivo exactos.
- Un módulo sin `configSchema` que reciba configuración produce error claro;
  con esquema, la configuración es opcional si el esquema lo permite.
- `enabled: false` desactiva el módulo en ese bot (no se resuelve ni
  ejecuta nada); `config` nunca se comparte entre bots: dos bots pueden
  activar el mismo módulo con valores distintos y sin fugas.

## 7. Transversales: límites, planificador y errores

En `config.ts`, junto a `modules`:

```ts
tasks: [tareaLatido, tareaDiaria],          // tareas del propio bot (defineTask)
scheduler: {
  timezone: 'Europe/Madrid',                 // zona IANA por defecto; sin ella, 'UTC'
  coordination: 'auto',                      // 'auto' (Redis si hay caché) | 'redis' | 'none'
},
limits: {
  storage: 'auto',                           // 'auto' | 'redis' | 'memory'
  cooldownFailure: 'deny',                   // ante fallo de almacenamiento: 'deny' | 'allow'
  rateLimitFailure: 'deny',
},
errorHandlers: [(informe) => { /* alertas propias, informes clasificados */ }],
```

- Las políticas de cooldown y rate limit se declaran **por comando o
  handler** (`cooldown`, `rateLimit`) con alcance, duración/ventana y
  mensaje configurable; también como middleware con
  `createCooldownMiddleware` / `createRateLimitMiddleware`.
- `limits.storage: 'redis'` exige servicio de caché (fallo de arranque claro
  si no existe); con `'auto'` se usa Redis cuando hay caché y memoria si no.
- El planificador arranca siempre con zona explícita; las tareas pueden
  declarar la suya. Con `coordination: 'redis'` el cerrojo de ejecución
  exige caché; con `'none'` se asume una sola instancia (documentado).
- `errorHandlers` reciben el informe clasificado (categoría, severidad,
  recuperabilidad, contexto y error original) después del registro
  estructurado; un hook que falla no rompe el resto.

## Normas de seguridad

- Nunca secretos en `config.ts`, ni en código, ni en la salida de logs.
- `.env` gitignored; `.env.example` como plantilla sin valores reales.
- Los mensajes de error de validación enmascaran los secretos.
- Los registros de conexiones (`describePostgresUrl`, URL de Redis) omiten
  credenciales.
