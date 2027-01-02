# Aplicaciones

## apps/bots — bots de Discord

Cada bot es una aplicación independiente del workspace que consume
`@framework/core`. Todos comparten la misma estructura:

```
apps/bots/<bot>/
├── package.json          # name, main: dist/index.js, framework.kind, scripts
├── tsconfig.json         # extiende la base, referencia a packages/core
├── .env.example          # plantilla de secretos
├── prisma/
│   └── schema.prisma     # esquema y cliente generados por aplicación
├── src/
│   ├── index.ts          # entry: export main() y autoarranque si es proceso principal
│   ├── config.ts         # configuración estructural del bot (defineBot)
│   ├── env-schema.ts     # esquema de variables de entorno
│   ├── commands/         # comandos slash (un archivo por comando + index)
│   ├── events/           # listeners de eventos de Discord
│   ├── interactions/     # handlers de botones, menús y modales
│   ├── middleware/       # middleware global del bot (auditoría, etc.)
│   ├── modules/          # módulos activados en defineBot (demostrativos)
│   └── generated/        # cliente Prisma generado (gitignored)
└── test/                 # pruebas de la aplicación
```

### ralph-bot

Primer bot especializado de moderación y seguridad (Fase 1). Reutiliza el
framework completo (límites, planificador, middleware, interacciones,
permisos) sin añadir dependencias nuevas: solo `discord.js`, `@prisma/client`
y `@framework/core`.

- **Autorización por roles del servidor**: tres niveles (Administrador,
  Moderador, Ayudante) mapeados desde roles reales de Discord en la
  configuración por servidor. Ningún permiso nativo de Discord concede nivel:
  `ProveedorPermisosRalph` es fail-closed (sin configuración, miembro
  irre recuperable o fallo de base → sin concesiones). El propietario del
  servidor está protegido de toda sanción, incluso de las excepciones.
- **12 comandos de moderación**: `/ban` `/unban` `/kick` `/timeout`
  `/untimeout` `/warn` `/warnings` `/clearwarnings` `/purge` `/slowmode`
  `/lock` `/unlock`, con validación de entradas (ids de 17–20 dígitos,
  duraciones ≤28 d), comprobación de jerarquía (moderador y bot) y registro
  del **resultado real**: si Discord rechaza la acción, el caso queda
  `failed` y jamás se informa de éxito.
- **Sanciones progresivas por servidor**: escalones `advertencias → acción`
  (nada/timeout/kick/ban) configurables por asistente o `/config`; se aplican
  tras cada `/warn` con su propio caso (actor: Ralph).
- **Sistema de casos**: numeración secuencial única por servidor en
  transacción serializable (reintentos ante P2034), historial y advertencias
  activas aisladas por servidor; `clearwarnings` marca `cleared` y registra la
  limpieza en la misma transacción.
- **Auditoría**: embed por acción en el canal configurado (best-effort: un
  canal caído nunca rompe una moderación ya ejecutada) y fila `RalphCase`
  persistente con `outcome`/`status` reales.
- **Excepciones**: usuarios, roles y canales excluidos de moderación — jamás
  relajan la protección del propietario ni la jerarquía de Discord.
- **/setup** (asistente de 6 pasos con menús/botones/modales, cancelable sin
  guardados parciales), **/config roles|logs|sanctions|exceptions|status** y
  **/help** generado desde los metadatos reales respetando la visibilidad por
  nivel.
- **Sincronización de comandos**: bulk overwrite en cada arranque; ámbito por
  variables (`RALPH_DEV_GUILD_ID` → servidor de desarrollo, por defecto
  global, `RALPH_SYNC_COMMANDS=false` → desactivado).
- Base de datos propia: `bot_ralph` (Prisma, migración aplicada). Variables:
  `DISCORD_TOKEN`, `DATABASE_URL`, `RALPH_DEV_GUILD_ID?`,
  `RALPH_SYNC_COMMANDS?`.
- **Fase 2 — protección automática**: anti-spam/anti-flood (frecuencia,
  repetición por similitud, multicanal), control de menciones
  (@everyone/@here, exceso, acoso), filtros (palabras, frases, invitaciones,
  dominios, enlaces, patrones regex), anti-raid (incorporaciones masivas con
  proporción de cuentas nuevas), alertas interactivas con botones (advertir /
  timeout / expulsar / banear / borrar / ignorar / falso positivo / caso,
  con reclamo exclusivo contra sanciones duplicadas y persistencia frente a
  reinicios), sanciones automáticas acotadas (eliminar/advertir/timeout:
  jamás baneos por sospecha), `/emergencia` con captura y restauración solo
  de los cambios hechos por Ralph, y `/alertas`. Todo configurable por
  servidor con `/config proteccion` (y el paso del asistente).
- **Guild Registry y User Registry**: activados (módulos del framework) con
  las tablas `Guild`, `User` y `UserGuild` en su propia base; el User
  Registry mantiene un registro global por usuario con pertenencias
  históricas por servidor.
- **Autoridad nativa**: el propietario del servidor y los miembros con el
  permiso nativo `Administrator` de Discord son Administradores de Ralph
  sin configuración previa (comprobado en tiempo de ejecución; un cambio de
  propietario surte efecto inmediato). Los roles internos (Administrador,
  Moderador, Ayudante) siguen configurándose por servidor con `/setup` y
  `/config`.
- **/start**: punto de entrada según estado (asistente para propietario/
  admin nativo, resumen para niveles de Ralph, explicación pública para
  miembros).
- Fuera de alcance: dashboard/API, PM2, publicación npm, otros bots.

## apps/dashboard — futuro

Panel web centralizado para administrar todos los bots. Hoy solo existe su
README explicativo. Cuando se implemente: se añade `apps/dashboard` al globo de
workspaces sin reorganizar nada, reutiliza `database`/`cache`/`logger` y habla
con los bots a través de la API. **Los bots no dependerán de él.**

## apps/api — futuro

API/backend de comunicación entre el dashboard, los servicios compartidos y
los bots (autenticación, configuración, módulos, estadísticas, logs, gestión
de servidores). Hoy solo existe su README explicativo. Mismas reglas de
incorporación que el dashboard; reutiliza los paquetes del framework sin
introducir dependencias web en los paquetes existentes.

## Registro de aplicaciones

Una carpeta bajo `apps/bots` se considera aplicación cuando su `package.json`
declara:

```json
"framework": { "kind": "discord-bot", "display": "Nombre visible" }
```

Los scripts `scripts/start.mjs` y `scripts/build.mjs` descubren las
aplicaciones por esta marca, así que incorporar un bot nuevo no exige tocar
la raíz (ver `docs/ADDING-A-BOT.md`).
