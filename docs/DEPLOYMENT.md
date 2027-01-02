# Desarrollo y despliegue

## Entornos probados y pendientes

| Entorno | Estado |
| --- | --- |
| Linux (Ubuntu/Debian, Node 24) | **Probado**: compilación, suite completa (387 pruebas), ambos bots, PostgreSQL 17 y Redis 8 reales |
| Windows 11 | **Pendiente**: los scripts son Node puro sin sintaxis de shell (compatibles por construcción); sin ejecución real en esta entrega |
| macOS | No requerido; scripts igualmente Node puro |

## Desarrollo (Windows 11 o cualquier sistema)

1. Requisitos: **Node.js ≥ 20** y PostgreSQL y Redis nativos
   (instaladores oficiales; nada de Docker/WSL).
2. `npm install` en la raíz (npm Workspaces resuelve los paquetes locales).
3. Copia `apps/bots/<bot>/.env.example` → `.env` y completa secretos
   (token, URLs). Sin `DISCORD_TOKEN` el bot arranca en **modo local**
   (validación + infraestructura, sin conexión simulada).
4. `npm run db:migrate -w <bot>` para crear/aplicar migraciones.
5. `npm start` (compila y ejecuta; selección interactiva o `--app=<bot>`).
   `npm run check -- --app=<bot>` comprueba salud e informa del planificador.

Scripts y rutas: todo el código de automatización es **Node puro**
(`scripts/*.mjs`), sin sintaxis exclusiva de Windows o Linux. Las únicas
invocaciones externas (`npx --no-install prisma`/`tsc` vía `spawnSync` con
`shell: true`) funcionan con `cmd` y `sh` por igual. No se usa Docker,
Docker Compose ni Kubernetes.

## Diferencias relevantes Windows → Ubuntu VPS

- **PostgreSQL/Redis**: en Windows se instalan como servicios nativos; en
  Ubuntu, `apt install postgresql redis-server` (o servicios gestionados).
  El framework solo necesita host/puerto al alcance.
- **Credenciales**: `.env` por bot en su carpeta; idéntico en ambos sistemas.
- **Migraciones**: los mismos comandos (`npm run db:migrate:deploy -w <bot>`);
  el usuario de desarrollo necesita `CREATEDB` para `migrate dev`
  (shadow database); en despliegue basta `migrate deploy` (aditivo, seguro).
- **Señales**: `SIGINT`/`SIGTERM` controlados (`Ctrl+C` en Windows también
  apaga de forma ordenada).
- **Rutas**: ninguna ruta absoluta en el código; todo con `join`/`resolve`.

## Despliegue persistente (futuro)

El despliegue simultáneo de múltiples bots en un VPS Ubuntu podrá
incorporarse posteriormente a PM2 (u otro supervisor de procesos) **sin
conviértirlo en dependencia del framework**: `npm start -- --app=<bot>`
(lanzamiento por bot) funciona de forma independiente; `npm run check` sirve
de sonda de salud para el supervisor. PM2 queda fuera del alcance actual.

## Preparación para publicación npm (pendiente)

Los paquetes (`@framework/*`) tienen `main`/`types`/`exports`/`files`
(`dist/`)/`engines` correctos y funcionan como workspaces locales. Antes de
una publicación real quedaría: sustituir las dependencias entre paquetes
(`"0.1.0"` de workspace) por rangos públicos, decidir `peerDependencies`
(`discord.js`, `prisma`/`ioredis` según paquete), añadir `repository`,
`license` y CI de publicación, y ejecutar `npm pack` + instalación externa
real para validar el consumo fuera del monorepo (no probado todavía).
