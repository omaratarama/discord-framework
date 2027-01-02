# Informe técnico — Ralph Bot, Fase 1: Fundación y Moderación Principal

Fecha: 2027-01-02 · Versión del monorepo: 0.1.0 · Entrega: Ralph Fase 1 sobre
las 8 entregas previas del framework.

## 1. Resumen

Se ha implementado Ralph (`apps/bots/ralph-bot`) como primer bot especializado
de moderación y seguridad, reutilizando el framework existente **sin añadir
ninguna dependencia nueva** y sin duplicar funcionalidad. Fase 1 completa:
autorización por roles con niveles, 12 comandos de moderación con registro de
resultado real, sanciones progresivas configurables por servidor, sistema de
casos con numeración secuencial transaccional, auditoría con embeds,
excepciones, asistente `/setup`, gestión `/config`, `/help` generado desde
metadatos y sincronización de comandos por bulk overwrite configurable.

Verificación ejecutada hoy (nada simulado):

- **Pruebas**: 443 ejecutadas, 443 superadas, 0 omitidas (55 archivos; Redis y
  PostgreSQL reales, en vivo). De ellas, **56 nuevas de Ralph** en 3 archivos:
  `proveedor-autoridad.test.ts` (17), `comandos.test.ts` (21),
  `configuracion.test.ts` (18). Las 387 previas del monorepo siguen pasando:
  sin regresiones.
- **Compilación**: `npm run build` → «Compilación completa: 3 aplicación(es)».
  Typecheck de pruebas: 0 errores.
- **Arranque y salud**: `node scripts/start.mjs --app ralph-bot --mode check`
  con PostgreSQL real → `Resultado general: CORRECTO` (database SELECT 1,
  planificador iniciado, Discord omitido por falta de token, componentes
  registrados: 15 comandos, 23 handlers de interacción, autorizador activo).
  `bot-principal` y `bot-secundario` también verificados: CORRECTO.
- **Migración**: `prisma migrate status` sobre `bot_ralph` → «1 migration
  found… Database schema is up to date!».

## 2. Estructura real de Ralph

```
apps/bots/ralph-bot/
├── package.json              # framework.kind discord-bot; deps: core, prisma, discord.js
├── .env / .env.example       # secretos locales (gitignored) y plantilla
├── prisma/schema.prisma       # RalphGuildConfig, RalphCaseCounter, RalphCase
├── prisma/migrations/…/migration.sql  # aplicada a bot_ralph
├── src/
│   ├── index.ts              # aplica .env antes de evaluar config (importación tardía)
│   ├── config.ts             # defineBot + roles por nivel (defineRole) + servicios
│   ├── tipos.ts              # niveles, tipos de caso, escalones, ConfigRalph
│   ├── dependencias.ts       # contenedor único (repositorios, proveedor, logger)
│   ├── proveedor-permisos.ts # ProveedorPermisosRalph (fail-closed, TTL 10 s)
│   ├── autoridad.ts          # jerarquía, propietario, excepciones, rechazos
│   ├── auditoria.ts          # embeds de registro (best-effort) al canal configurado
│   ├── duracion.ts           # parseo/validación de duraciones (máx. 28 d)
│   ├── comandos/             # 12 de moderación + setup + config + help (+registro.ts)
│   ├── interacciones/        # asistente (pasos, formularios) y config-ui/handlers
│   ├── moderacion/           # acciones reales contra Discord y escalada progresiva
│   └── persistencia/         # repositorios de configuración y casos (Prisma)
└── test/                     # helpers + 3 suites (56 pruebas)
```

## 3. Comandos implementados (15)

| Comando | Permiso exigido | Comportamiento verificado |
|---|---|---|
| `/ban` | `ralph.ban` | baneo real + caso `applied`; jerarquía/propietario/excluidos rechazados sin caso |
| `/unban` | `ralph.unban` | id 17–20 dígitos (menciones aceptadas); caso `reverted`; id inválido sin registro; fallo de API → caso `failed` |
| `/kick` | `ralph.kick` | expulsa; ausente → rechazo; fallo de API → caso `failed` |
| `/timeout` | `ralph.timeout` | duración 30s/10m/2h/7d…, máx. 28 d; inválida/excedida → rechazo previo a actuar |
| `/untimeout` | `ralph.untimeout` | retira el timeout; ausente → rechazo |
| `/warn` | `ralph.warn` | registra advertencia `active`; aplica escalada configurada con caso propio (actor: Ralph) |
| `/warnings` | `ralph.warnings` | efímera; activas/historial solo del servidor consultado |
| `/clearwarnings` | `ralph.clearwarnings` | limpia + registra en una transacción serializable |
| `/purge` | `ralph.purge` | 1–100 mensajes; canal excluido → rechazo; fallo → caso `failed` |
| `/slowmode` | `ralph.slowmode` | 0–21600 s; canal excluido → rechazo |
| `/lock` `/unlock` | `ralph.lock/unlock` | permiso SendMessages de @everyone; caso por acción |
| `/setup` | `ralph.config` | asistente de 6 pasos, cancelable sin guardados parciales |
| `/config` | `ralph.config` | roles/logs/sanctions/exceptions/status |
| `/help` | — (todos) | generado desde `entradasAyuda`; visibilidad por nivel real |

## 4. Autorización por roles

`ProveedorPermisosRalph` implementa `PermissionProvider`: cruza los roles
reales del miembro (REST `guildMember`) con los mapeados en la configuración
del servidor y concede `role:ralph-admin|moderador|ayudante`. Verificado:
nivel exacto por rol; sin configuración o incompleta, nadie autorizado; miembro
irre recuperable o fallo de base → sin concesiones (fail-closed); **un
permiso nativo de Discord (Administrator) no concede nada**; roles de otro
servidor no conceden aquí; `invalidar()` hace inmediato el efecto de cambios;
`nivelDe()` alimenta `/help`.

Jerarquía (`rechazoDeSancion`, verificado como función pura y vía comandos):
propietario (incluso con excepciones) > uno mismo > bots > excluidos por
usuario/rol > jerarquía del moderador (`posicion ≥` rechaza) > jerarquía del
bot. Las interacciones de configuración exigen `ralph.config` y el invocante
debe coincidir con el moderador declarado (`esInvocante`).

## 5. /setup, /config y /help

- **/setup**: pasos roles(admin→moderador→ayudante) → canal → política
  (presets o formulario personalizado) → excepciones → resumen → guardar.
  Guardar exige ≥1 rol de Administrador; cancelar borra solo la fila
  incompleta; nada queda activo hasta confirmar. Verificado de extremo a
  extremo con PostgreSQL real.
- **/config**: menús de nivel→roles, canal (alta/baja), políticas, excepciones
  (reemplazo completo de listas, ids 17–20 dígitos), estado. Cada cambio
  registra caso `config` y invalida la autorización al instante.
- **/help**: campos por categoría filtrados por nivel del invocante;
  detalle por comando con sintaxis/ejemplos/restricciones; servidor sin
  configurar → aviso de /setup pendiente.

## 6. Sincronización de slash commands

Bulk overwrite en cada arranque según `commandSync`:
`RALPH_DEV_GUILD_ID` → ámbito `guild` (servidor de desarrollo); por defecto
`global`; `RALPH_SYNC_COMMANDS=false` → `off` (omite la sincronización). Las
variables se aplican antes de evaluar la definición (importación tardía de
config en `index.ts`). El alcance se decide y valida al construir; **sin token
de Discord no se ejecutó ninguna sincronización real** (ver limitaciones).

## 7. Modelo de datos y migraciones

Tres tablas en la base propia `bot_ralph` (Prisma): `RalphGuildConfig`
(config por servidor, `escalation` JSON, `setupComplete`), `RalphCaseCounter`
(numeración por servidor) y `RalphCase` (caso con `outcome`/`status`,
`@@unique([guildId, caseNumber])` e índices). Migración
`20270102000000_moderacion_ralph` aplicada y verificada con
`migrate status`. La numeración se reserva en transacción serializable
(upsert+increment+create) con reintentos ante P2034.

## 8. Seguridad (verificada en pruebas)

- **Entradas**: ids de Discord 17–20 dígitos (con mención se normaliza);
  duraciones con formato estricto y tope 28 d; motivos truncados a 500;
  política ≤10 pasos, umbrales únicos, timeout acotado; excepciones solo ids
  válidos — un valor inválido no guarda nada parcial.
- **Autorización**: fail-closed en proveedor y gestor (`provider-error`);
  permiso nativo sin rol → denegado; sin servidor → sin concesiones.
- **Jerarquía y protección**: propietario jamás sancionable; sin
  autoescalada; bots no sancionables; moderador/bot por debajo del objetivo.
- **Ejecución**: nunca se informa éxito si Discord rechazó (caso `failed`
  con error persistido en metadata); auditoría best-effort no rompe la acción.
- **Persistencia**: aislamiento por servidor verificado (casos, numeración y
  configuración); concurrencia: 10 `/warn` paralelos → numeración 1–10 única;
  dos `clearwarnings` paralelos → ninguna advertencia contada dos veces
  (suma = 5); escalada automática con su propio caso y moderador = bot.
- **Canal de auditoría caído**: la acción se ejecuta y el caso se registra
  (verificado con canal inexistente).

## 9. Defectos reales encontrados y corregidos durante las pruebas

1. `ayuda.ts`: `ORDEN_NIVEL` no incluía `ninguno`, por lo que `/help`
   (nivel «todos») quedaba oculto para usuarios sin rol de Ralph.
2. `RepositorioConfig.leer`: lanzaba si la fila estaba a medio configurar
   (escalera vacía del asistente), rompiendo consultas de comandos; ahora se
   lee como vacía y degrada a «sin sanción progresiva».
3. `RepositorioCasos`: un único reintento de P2034 no sobrevivía alta
   concurrencia; ahora reintenta hasta 4 veces con espera creciente y jitter.
4. (Pruebas) `canalFake` no respetaba la opción de fallo en `bulkDelete`.

## 10. Cambios del framework (mínimos y documentados)

- `@framework/commands` (`types.ts`): `CommandData` ahora admite builders
  con opciones o con subcomandos — antes un comando con opciones no podía
  tiparse (limitación real que Ralph evidenció).
- `@framework/interactions` (`responder.ts`): `ephemeralReply` acepta
  `InteractionReplyOptions` (embeds efímeros), aditivo y retrocompatible.
- `@framework/core` (`definition.ts`/`wiring.ts`): `commandSync` admite
  `scope: 'off'` para omitir la sincronización.
- Documentación actualizada: `docs/APPS.md` (sección ralph-bot),
  `docs/PACKAGES.md` y `docs/ADDING-A-BOT.md` (los tres cambios anteriores).

## 11. Dependencias añadidas

Ninguna nueva para Ralph: `discord.js`, `@prisma/client` (ya usadas) y
`@framework/core`. Prisma y vitest ya existían como herramientas del
monorepo.

## 12. Configuración y ejecución

```bash
cd apps/bots/ralph-bot
cp .env.example .env        # DISCORD_TOKEN y DATABASE_URL
npm run db:migrate:deploy    # aplicar la migración a la base del bot
# variables opcionales: RALPH_DEV_GUILD_ID, RALPH_SYNC_COMMANDS=false
cd ../.. && node scripts/start.mjs --app ralph-bot   # o npm start
node scripts/start.mjs --app ralph-bot --mode check   # comprobación de salud
```

## 13. Limitaciones y pendientes no verificables en este entorno

- **Sin token de Discord**: no se ejecutó conexión real a la API ni el bulk
  overwrite contra Discord (solo la selección de ámbito y el registro de
  comandos). La consulta REST de roles se verificó a nivel constructor y con
  la dependencia inyectada que la prueba simula; con token real, el proveedor
  usa `Routes.guildMember`.
- **Flujos de interacción** (botones/menús/modales y respuestas efímeras):
  verificados a nivel de handler con dobles de interacción y persistencia
  real; el render final en Discord queda pendiente de un arranque con token.
- La suite de Ralph requiere PostgreSQL en vivo (se omite con `skipIf` si no
  hay conexión); Redis solo lo requieren las pruebas del framework.
- Fase 2/3 (anti-spam, anti-raid, detecciones, dashboard, API, PM2,
  publicación): fuera de alcance, estructura preparada, nada iniciado.

## 14. Confirmación de criterios de cierre

- [x] Ralph compila e inicia con PostgreSQL real (modo check CORRECTO).
- [x] 12 comandos de moderación con validación, jerarquía y caso real.
- [x] Sanciones progresivas configurables y aplicadas con caso propio.
- [x] Numeración de casos única por servidor, transaccional, verificada.
- [x] Auditoría con embeds + persistencia con resultado real.
- [x] Autorización por roles de Ralph, fail-closed, sin permisos nativos.
- [x] /setup completo y cancelable; /config funcional; /help por nivel.
- [x] Excepciones sin relajar propietario ni jerarquía.
- [x] Sincronización bulk overwrite con ámbito configurable y opción off.
- [x] Suite automatizada: 443/443 (56 de Ralph), build 3 apps, typecheck 0.
- [x] Sin regresiones: bot-principal y bot-secundario CORRECTO, 387 previas.
- [x] Cambios de framework mínimos y documentados; documentación actualizada.
- [ ] Integración real con Discord (requiere token; señalada en limitaciones).
