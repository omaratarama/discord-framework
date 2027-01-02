# Discord Framework

Framework profesional, modular y reutilizable para construir **múltiples bots de
Discord** desde un mismo monorepo, con la arquitectura de un paquete publicable.

**Estado: desarrollo inicial completo (8/8 entregas) — versión 0.1.0.**

Framework para construir y mantener **múltiples bots de Discord** durante
años: paquetes reutilizables, aislamiento total por bot, permisos
fail-closed, persistencia Prisma con transacciones, Redis aislado,
cooldowns/rate limiting atómicos, planificador con cron, sistema de módulos
versionados con dependencias, métricas y gestión central de errores.

## Qué incluye

- Monorepo con **npm Workspaces** y separación real entre `apps/` y `packages/`.
- Paquetes del framework con API pública tipada y estricta:
  `@framework/core`, `@framework/validation`, `@framework/logger`,
  `@framework/database` (PostgreSQL + Prisma), `@framework/cache` (Redis),
  `@framework/shared`, `@framework/commands`, `@framework/events`,
  `@framework/interactions`, `@framework/permissions`, `@framework/middleware`,
  `@framework/modules`, `@framework/limits` (cooldowns y rate limiting),
  `@framework/scheduler` (tareas) y `@framework/metrics` (observabilidad).
- **Comandos slash** con subcomandos y grupos, registro y despacho por bot,
  gestión de errores y respuestas seguras (`reply`, `deferReply`, `editReply`,
  efímeras).
- **Eventos de Discord** tipados, con `once`, deduplicación y errores
  aislados por listener.
- **Interacciones** (botones, menús, modales) con enrutado centralizado,
  customIds con namespace y versionado, y prevención de dobles confirmaciones.
- **Permisos y autorización**: permisos propios y nativos de Discord, roles con
  herencia y jerarquía, proveedores desacoplados (en memoria hoy, PostgreSQL
  mañana), denegación por defecto y decisiones explicables.
- **Middleware** tipado con prioridades, compartido por comandos e
  interacciones, con middleware global por bot y específico por definición.
- **Validación de datos** (`s.*`): objetos anidados, arrays, límites,
  transformaciones seguras e inferencia de tipos.
- **Persistencia**: transacciones interactivas con propagación de contexto,
  base de repositorios, migraciones por bot (ver docs/MIGRATIONS.md),
  `CacheApi` tipada sobre Redis y proveedor de permisos persistente con
  caché invalidable.
- **Sistema de módulos** (`@framework/modules`): módulos versionados con
  dependencias semver (obligatorias y opcionales), resolvedor con orden de
  inicialización y detección de ciclos, contexto controlado por módulo
  (config validada por bot, registros, permisos, servicios), registro de
  servicios con autorización por dependencia declarada y ciclo de vida con
  reversión exacta (sin registros residuales ni errores ocultos). Incluye
  `guild-registry` (servidores del bot; activado por defecto) y
  `user-registry` (registro global de usuarios con pertenencias;
  desactivado por defecto), configurables por instancia.
- **Cooldowns y rate limiting** (`@framework/limits`): políticas por comando o
  handler (alcances por usuario, servidor, comando, global o clave),
  ventana fija y cubo de fichas, memoria o Redis **atómico** (Lua), y
  comportamiento explícito ante fallos del almacenamiento.
- **Scheduler** (`@framework/scheduler`): tareas por intervalo, fecha y cron
  (zona horaria IANA explícita), ejecución única, pausa/reanudación, sin
  solapamientos, coordinación opcional entre instancias por Redis.
- **Métricas y observabilidad** (`@framework/metrics`): contadores, gauges y
  duraciones con etiquetas acotadas, snapshot consultable; alimentadas
  automáticamente desde comandos, interacciones, eventos y tareas.
- **Logging avanzado y gestión de errores**: contexto estructurado,
  enmascarado de secretos, clasificación de errores por categoría y
  severidad, hooks por bot y errores aislados sin ocultar el original.
- Ralph (`ralph-bot`), bot de moderación y seguridad con autorización por
  sí, cada uno con su `.env`, su esquema Prisma, sus migraciones y sus propios
  comandos/eventos/interacciones.
- `npm start` desde la raíz: selecciona la aplicación, valida su configuración,
  inicializa infraestructura, conecta con Discord si hay token y gestiona el
  apagado controlado.
- Modo local de desarrollo **sin `DISCORD_TOKEN`**: valida configuración,
  componentes y infraestructura sin conectarse a Discord.
- Pruebas con **Vitest** (387 en 52 archivos): unitarias, de integración,
  end-to-end, multi-bot, de resiliencia y de carga con servicios reales
  (PostgreSQL y Redis) cuando están disponibles.

## Requisitos

- **Node.js 20 o superior** (recomendado: LTS 22).
- **PostgreSQL** (nativo, p. ej. 16/17) escuchando en `localhost:5432`.
- **Redis** (nativo) escuchando en `localhost:6379`.
- Windows 11, macOS o Linux: los scripts son Node puro, sin sintaxis de shell.
  No se usa Docker, ni servicios externos de pago.

## Instalación

```bash
npm install
```

## Uso rápido

```bash
npm start                      # compila y ejecuta el bot (selección interactiva)
npm start -- --app=ralph-bot   # ejecuta un bot concreto
npm run check -- --app=ralph-bot   # valida config + salud de infraestructura
npm test                       # compila y ejecuta todas las pruebas
npm run build                  # solo compilar (Prisma + TypeScript)
```

Sin `DISCORD_TOKEN` definido, el bot arranca en **modo local de desarrollo**:
valida la configuración, inicia los servicios de PostgreSQL/Redis que estén
configurados en `.env` y no intenta conectarse a Discord. No se simulan
conexiones: lo que no está disponible falla o se omite de forma explícita.

## Ejemplo de uso del framework

```ts
import { buildCustomId, defineBot, defineCommand, defineEvent, defineButtonHandler } from '@framework/core';
import { Events, SlashCommandBuilder } from 'discord.js';

const BOTON_PING = buildCustomId({ namespace: 'ping', name: 'refrescar', version: 'v1' });

export const botDefinition = defineBot({
  id: 'mi-bot',
  name: 'Mi Bot',
  envSchema,                      // esquema tipado de variables (ver docs/CONFIGURATION.md)
  intents: ['Guilds'],
  commands: [
    defineCommand({
      name: 'ping',
      data: new SlashCommandBuilder().setName('ping').setDescription('Comprueba la latencia'),
      async execute({ respond }) {
        await respond.deferReply({ flags: 'Ephemeral' });
        await respond.editReply({ content: 'Pong.' });
      },
    }),
  ],
  events: [
    defineEvent({
      id: 'log-operatividad',
      name: Events.ClientReady,
      once: true,
      async execute([client], { logger }) {
        logger.info(`Operativo en ${client.guilds.cache.size} servidor(es).`);
      },
    }),
  ],
  interactionHandlers: [
    defineButtonHandler({
      customId: BOTON_PING,
      async handle({ respond }) {
        await respond.update({ content: 'Re-medido.' });
      },
    }),
  ],
});
```

## Estructura

```
discord-framework/
├── apps/
│   ├── bots/            # bots de Discord (independientes entre sí)
│   │   └── ralph-bot/
│   ├── dashboard/       # futuro: panel de administración (solo README)
│   └── api/             # futuro: API centralizada (solo README)
├── packages/            # framework reutilizable
│   ├── core/            # API pública: createBot / runBot / fachada
│   ├── commands/        # comandos slash (subcomandos, dispatcher)
│   ├── events/           # listeners tipados de eventos de Discord
│   ├── interactions/     # botones, menús, modales y respuestas seguras
│   ├── permissions/      # permisos, roles y autorización
│   ├── middleware/       # cadena de middleware tipada
│   ├── validation/      # esquemas tipados de configuración
│   ├── logger/          # registro estructurado
│   ├── database/        # infraestructura PostgreSQL + Prisma
│   ├── cache/           # infraestructura Redis con prefijos
│   ├── modules/         # sistema de módulos, dependencias y servicios
│   ├── limits/           # cooldowns y rate limiting (memoria/Redis)
│   ├── scheduler/        # tareas programadas (intervalo, fecha, cron)
│   ├── metrics/          # métricas con etiquetas acotadas
│   └── shared/          # contratos comunes (ciclo de vida, .env, errores)
├── scripts/             # arranque y compilación centralizados
├── test/                # pruebas de estructura y aislamiento
├── docs/                # documentación completa
└── package.json         # workspaces + scripts raíz
```

## Para comenzar

1. `npm install` (raíz; Node ≥ 20, PostgreSQL y Redis nativos accesibles).
2. Copia `apps/bots/<bot>/.env.example` → `.env` y completa secretos.
   Sin `DISCORD_TOKEN` el bot arranca en modo local (sin conexión simulada).
3. `npm run db:migrate -w <bot>` (migraciones, manuales y no destructivas).
4. `npm start` (compila y ejecuta; `npm run check` comprueba salud).

## Documentación

| Documento | Contenido |
| --- | --- |
| [docs/INSTALL.md](docs/INSTALL.md) | Instalación (Windows 11 y general) |
| [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) | Flujo completo: de clonar a bot en marcha |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | Configuración por bot: `config.ts` + `.env` |
| [docs/RUNNING.md](docs/RUNNING.md) | Ejecución, modos, apagado y diagnóstico |
| [docs/ADDING-A-BOT.md](docs/ADDING-A-BOT.md) | Incorporar un nuevo bot, paso a paso |
| [docs/MODULES.md](docs/MODULES.md) | Desarrollo de módulos (API y contrato) |
| [docs/MIGRATIONS.md](docs/MIGRATIONS.md) | Migraciones Prisma y contrato de modelos |
| [docs/PACKAGES.md](docs/PACKAGES.md) | Paquetes: propósito y API pública |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Arquitectura, capas, grafo y decisiones |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Windows vs Ubuntu VPS, PM2 futuro, npm pendiente |
| [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md) | Verificación de la versión 0.1.0 |
| [docs/APPS.md](docs/APPS.md) | Aplicaciones actuales y futuras |
| [docs/CONVENTIONS.md](docs/CONVENTIONS.md) | Convenciones de desarrollo |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Las 8 entregas y la futura web/API |

## Comandos principales

| Comando | Descripción |
| --- | --- |
| `npm start` | Compila y ejecuta la aplicación seleccionada |
| `npm run check` | Compila, arranca en modo comprobación y reporta salud |
| `npm run build` | Genera clientes Prisma y compila TypeScript |
| `npm test` / `npm run test:watch` | Pruebas con Vitest |
| `npm run typecheck` | Compilación + verificación de tipos de pruebas |

## Licencia

Proyecto privado (`UNLICENSED`): no publicado en npm por ahora; la estructura de
los paquetes (`files`, `exports`, `types`) deja preparada esa posibilidad.
