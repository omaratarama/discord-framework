# Lista de verificación de release (v0.1.0)

Estado de la versión inicial del framework. Cada punto se ejecutó realmente
en la entrega final salvo los marcados PENDIENTE.

## Compilación y tipos

- [x] `node scripts/build.mjs`: compilación completa (2 apps, Prisma).
- [x] `npm run typecheck`: 0 errores (TypeScript estricto, sin `any`).

## Pruebas (ejecutadas, no simuladas)

- [x] Suite completa: **387/387 en 52 archivos** con PostgreSQL 17 y Redis 8
  reales (unitarias, integración, E2E, multi-bot, resiliencia, carga).
- [x] Migraciones por bot: historial aplicado y sincronizado (`migrate status`).
- [ ] Conexión real a la API de Discord: PENDIENTE (sin credenciales
      válidas); cableado verificado con clientes simulados.

## Bots de ejemplo

- [x] `npm start` (ralph-bot): arranque, Guild Registry, planificador
  y apagado limpio.
- [x] `npm run check -- --app ralph-bot`: database/planificador/esquema asegurado
  CORRECTO, resultado general CORRECTO.
- [x] retirados `bot-principal`/`bot-secundario` (Fase 2 de Ralph): sus pruebas
  1 tarea), resultado general CORRECTO.

## Seguridad

- [x] Sin secretos reales en `.env.example` (marcadores locales), `.env`
  gitignored, secretos enmascarados en logs y validación.
- [x] Autorización fail-closed en todos los caminos (auditoría entrega 7).
- [x] Aislamiento multi-bot demostrado con pruebas (cooldowns, permisos,
  métricas, datos, namespaces Redis).
- [x] Scripts de Node puro sin shell-dependencias (compatibles
  Windows/Ubuntu por construcción; ejecutado en Linux).

## Dependencias y empaquetado

- [x] `npm install` idempotente con lockfile (sin cambios pendientes).
- [x] `engines: node>=20` en root, los 15 paquetes y las 2 apps.
- [x] `main`/`types`/`exports`/`files: [dist]` en todos los paquetes;
  versiones consistentes `0.1.0`.
- [x] ZIP sin `node_modules`, `dist`, `src/generated`, `.env`, logs ni
  temporales (verificado con listado del archivo).

## Documentación

- [x] Conjunto completo: README, ARCHITECTURE, PACKAGES, APPS, INSTALL,
  CONFIGURATION, RUNNING, CONVENTIONS, ADDING-A-BOT, MIGRATIONS, MODULES,
  DEPLOYMENT, RELEASE-CHECKLIST, ROADMAP.
- [x] Documentación revisada contra el código real (sin funcionalidades
  descritas que no existan).

## Pendiente antes de publicación npm real

Sustituir dependencias de workspace por rangos públicos, peerDependencies
(discord.js/prisma/ioredis), `repository`/`license`, CI y validación de
consumo externo con `npm pack` (ver docs/DEPLOYMENT.md).
