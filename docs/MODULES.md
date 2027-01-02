# Guía de desarrollo de módulos

Un módulo es una pieza reutilizable que un bot activa con su propia
configuración: comandos, eventos, interacciones, tareas, servicios, permisos
y acceso controlado a la infraestructura. Los módulos de negocio (economía,
XP, tienda…) se construirán con este contrato; los `example-*` de los bots de
demostración son ejemplos reales y funcionales.

## 1. Definir un módulo

```ts
// apps/bots/<bot>/src/modules/mi-modulo.ts
import { defineModule, defineCommand, defineTask, s } from '@framework/core';
import { SlashCommandBuilder } from 'discord.js';

export const miModulo = defineModule({
  id: 'mi-modulo',              // slug único; identidade de tareas y métricas
  name: 'Mi módulo',
  version: '1.0.0',             // x.y.z (semver)
  description: 'Qué aporta el módulo.',
  dependencies: [               // opcional: módulos requeridos u opcionales
    { id: 'otro-modulo', version: '^1.0.0' },
    { id: 'opcional-mod', optional: true },
  ],
  configSchema: s.object({      // opcional: config validada POR BOT
    interlocutor: s.string({ minLength: 1, maxLength: 30 }),
    enfasis: s.boolean(),
  }),
  defaultConfig: { interlocutor: 'mundo', enfasis: false },
  setup(context) { /* registrar comandos, eventos, tareas, servicios */ },
  start(context) { /* conectar/recursos en caliente */ },
  stop(context)  { /* liberar recursos propios */ },
});
```

- `dependencies` admite rangos semver (`*`, exacta, `^`, `~`, comparadores);
  las opcionales ausentes se saltan sin error; ciclos, faltantes o versiones
  incompatibles abortan el arranque con el camino completo.
- `configSchema` + `defaultConfig`: la config del bot se fusiona con los
  valores por defecto y se valida **antes** del `setup`; dos bots pueden
  activar el mismo módulo con configs distintas sin fugas.

## 2. Activarlo en un bot

```ts
// config.ts del bot
modules: [
  { module: miModulo, config: { interlocutor: 'ana' } },
  { module: otroModulo },
  { module: moduloDesactivado, enabled: false },  // no registra nada
],
```

## 3. El contexto controlado (`ModuleContext`)

Lo único que un módulo ve (nunca las tripas del núcleo):

| Vista | Qué ofrece | Requisito del bot |
| --- | --- | --- |
| `logger` | registro con ámbito `module:<id>` | siempre |
| `config` | configuración validada | `configSchema` |
| `registrations` | `commands`/`events`/`interactions`/`middleware` | siempre |
| `permissions` | `registerRole` | `permissions` en `defineBot` |
| `services` | `provide` / `resolve` | siempre |
| `tasks` | registrar/pausar/cancelar tareas | siempre (planificador por bot) |
| `metrics` | series `module.<id>.*` | siempre |
| `limits` | cooldowns y rate limits con claves propias | siempre |
| `errors` | reportar errores a la gestión central | siempre |
| `database` | `DatabaseService` del bot | servicio `database` |
| `cache` | `CacheApi` (namespace del bot) | servicio `cache` |
| `discord` | `client` (conexión viva o `null`) | token Discord |

Si el bot no configuró una capacidad opcional, el uso correspondiente lanza
un error claro (`ModuleDependencyError`).

## 4. Registrar funcionalidades

```ts
setup({ registrations, tasks, metrics, services, logger }) {
  // Comandos: la misma defineCommand del bot (cooldown/rateLimit incluidos).
  registrations.commands.register(defineCommand({
    name: 'mi-comando',
    data: new SlashCommandBuilder().setName('mi-comando').setDescription('…'),
    cooldown: { duration: 10_000, scope: 'user' },
    execute: async ({ respond }) => { await respond.ephemeralReply('¡Hola!'); },
  }));

  // Eventos: defineEvent normal.
  registrations.events.register(defineEvent({ id: 'mi-evento', /* … */ }));

  // Interacciones: define*Handler con customId versionado.
  registrations.interactions.register(defineButtonHandler({ /* … */ }));

  // Middleware global del bot (capa transversal).
  registrations.middleware.use(defineMiddleware({ id: 'mi-capa', /* … */ }));

  // Tareas propias: id acotado mod:<id>:<tarea>; canceladas al detener el módulo.
  tasks.register(defineTask({
    id: 'mi-limpieza',
    schedule: { intervalMs: 60_000 },   // o { at } o { cron }
    async execute({ logger }) { logger.debug('barrido'); },
  }));
}
```

Los registros se hacen con los paquetes existentes: **no hay un sistema
paralelo**. La huella por módulo permite retirar exactamente lo aportado al
detenerse o al fallar la instalación (sin listeners, handlers, middleware,
tareas ni servicios residuales).

## 5. Servicios entre módulos

```ts
// proveedor (en setup):
services.provide('mi-servicio', (ctx) => crearServicio(ctx.config));
// consumidor (declara la dependencia; se resuelve en start):
const servicio = await services.resolve<MiServicio>('mi-servicio');
```

`resolve` exige que el consumidor haya **declarado la dependencia** del
proveedor (autorización declarativa); duplicados y desconocidos se rechazan.
Los servicios son singletons diferidos por instancia de bot.

## 6. Persistencia (contrato completo en docs/MIGRATIONS.md)

- Los modelos del módulo viven en el **esquema Prisma del bot que lo activa**
  (prefijo por dominio: `EconomyAccount`, `XpMember`…); migraciones por bot,
  nunca automáticas.
- Acceso por `database` del contexto + `RepositoryBase`: `current()` respeta
  la transacción activa propagada por `AsyncLocalStorage`.
- Economía/tienda con datos globales por usuario del despliegue: el contrato
  ya lo permite (guildId no es partición obligatoria).

## 7. Ciclo de vida y garantías

1. Instalación: validación de config → resolución de dependencias → `setup`
   en orden de dependencias. Un fallo revierte exactamente lo instalado y
   **conserva el error original**.
2. Arranque: `start` en orden de dependencias; un fallo detiene lo iniciado
   y propaga el original.
3. Parada: `stop` en orden **inverso**, continuando ante errores; retira
   registros, servicios, métricas quedan y **tareas del módulo canceladas**
   (sin temporizadores huérfanos).

## 8. Recomendaciones

- Estado del módulo en clausuras de su archivo (como `example-consumer`), no
  en variables globales compartidas entre bots.
- Reportar errores propios con `errors.report` para que entren en la
  clasificación central y los `errorHandlers` del bot.
- Exponer métricas con `metrics.counter/gauge/duration` (nombres ya acotados
  al módulo) y límites con `limits` (claves ya acotadas).
- Zona horaria explícita en tareas cron (por defecto la del planificador del
  bot; `UTC` si ninguna).
