# Guía de ejecución

## `npm start` desde la raíz

Un único comando, sin pasos manuales:

```bash
npm start
```

Qué hace:

1. `prestart` ejecuta `npm run build` (generación de clientes Prisma si
   cambiaron + compilación TypeScript incremental).
2. `scripts/start.mjs` descubre las aplicaciones en `apps/bots`.
3. Selecciona la aplicación:
   - `--app=<id>` (o `APP=<id>` de entorno), o
   - prompt interactivo si hay varias y hay terminal, o
   - la primera si no hay interacción posible.
4. Carga el `.env` de la aplicación y valida su configuración.
5. Inicializa los servicios configurados (PostgreSQL, Redis), los
   transversales (métricas, gestión de errores, límites y planificador) y
   los módulos declarados (config validada, dependencias resueltas,
   `setup`/`start` en orden de dependencias) y, si hay `DISCORD_TOKEN`,
   conecta con Discord y espera `ready`.
6. Permanece en ejecución; `Ctrl+C` apaga de forma controlada (Discord,
   módulos en orden inverso, planificador y límites, y servicios en orden
   inverso) y termina con código 0: sin temporizadores huérfanos.

Ejemplos:

```bash
npm start                              # selección interactiva o primera app
npm start -- --app=ralph-bot       # bot concreto
APP=ralph-bot npm start           # equivalente por variable
node scripts/start.mjs --list          # listar aplicaciones registradas
```

## Modo local de desarrollo (sin `DISCORD_TOKEN`)

Sin token, el bot arranca en **modo local de desarrollo**: valida la
configuración, valida también sus comandos, eventos e handlers de interacción
(duplicados, nombres, customIds), inicia los servicios que estén configurados y
**no** intenta conectarse a Discord. En producción (`NODE_ENV=production`) o si
el bot declara `discord: { required: true }`, la ausencia de token es un error.

No se simulan conexiones: lo que no está disponible falla con un mensaje
concreto o se omite de forma explícita en los registros.

## Registro de comandos slash ante Discord

Al conectar con token, el framework sincroniza los comandos declarados por el
bot según `commandSync` en su `config.ts`:

- `{ scope: 'global' }` (por defecto): comandos para todos los servidores
  (la propagación en Discord tarda hasta una hora).
- `{ scope: 'guild', guildId: '...' }`: comandos solo en el servidor de
  desarrollo indicado (propagación inmediata, ideal para iterar).

Sin comandos declarados no se toca la aplicación remota. Los fallos de
sincronización abortan el arranque con `BotStartupError`.

## Modo comprobación: `npm run check`

Arranca, comprueba la salud (Discord, cada servicio) y sale:

```bash
npm run check                          # app por defecto
npm run check -- --app=ralph-bot  # app concreta
```

Salida de ejemplo (servicios reales disponibles):

```
Comprobación del bot 'ralph-bot' (modo development):
  Discord: CORRECTO — conexión omitida (sin token / modo local)
  Servicio 'database': CORRECTO — SELECT 1 ejecutado correctamente
  Servicio 'cache': CORRECTO — PING/PONG correcto
Resultado general: CORRECTO.
```

Código de salida: 0 si todo está correcto, 1 si algo falla.

## Ejecutar un bot desde su carpeta

```bash
cd apps/bots/ralph-bot && npm start
```

Equivalente a la selección desde la raíz; el `.env` de la aplicación se carga
igual. Para desarrollo iterativo, la compilación se sigue haciendo desde la
raíz (`npm run build`).

## Apagado controlado

- `Ctrl+C` (SIGINT) y SIGTERM detienen primero Discord y después los
  servicios en orden inverso, con registros de cada paso, y terminan el
  proceso limpiamente.
- Si un servicio falla durante el arranque, los ya iniciados se revierten
  (rollback) y el error se reporta con el nombre del servicio.
- Las promesas rechazadas no manejadas se registran, se intenta el apagado y
  el proceso termina con código 1.

## Comandos raíz disponibles

| Comando | Descripción |
| --- | --- |
| `npm start` | Compila y ejecuta (selección de app) |
| `npm run check` | Compila, comprueba salud de infraestructura y sale |
| `npm run build` | Genera clientes Prisma + compila TypeScript |
| `npm test` / `npm run test:watch` | Pruebas Vitest |
| `npm run typecheck` | Compilación + tipos de las pruebas |

## Migraciones por aplicación (manual, nunca automáticas)

El arranque jamás ejecuta migraciones. Se hacen explícitamente por bot:

```bash
npm run db:migrate -w ralph-bot         # desarrollo (crea/aplica migraciones)
npm run db:migrate:deploy -w ralph-bot # despliegue (solo aplica pendientes)
npm run db:migrate:status -w ralph-bot   # estado del historial
npm run db:generate -w ralph-bot         # regenerar el cliente Prisma
```

Evita comandos destructivos (`prisma migrate reset`, `db push` con datos
importantes): no forman parte del flujo del framework.
