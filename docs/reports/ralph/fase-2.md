# Informe técnico — Ralph Bot, Fase 2: Automatización, Protección y Guild Registry

Fecha: 2027-01-02 · Versión del monorepo: 0.1.0 · Sobre las 8 entregas del
framework y la Fase 1 de Ralph. Informe en `docs/reports/ralph/fase-2.md`
(según la organización de informes exigida para Ralph).

## 1. Arquitectura implementada

- **Guild Registry** como módulo reutilizable del framework
  (`@framework/modules`), activable por bot, activado por defecto, con
  eventos de alta/salida/actualización/sincronización y almacenamiento en la
  base propia de cada bot (nunca central).
- **Motor de protección** de Ralph (`src/proteccion/`): detectores puros
  (anti-spam, menciones, filtros, anti-raid), ventanas temporales en memoria
  del proceso (sin consultas a PostgreSQL por mensaje), motor integrador con
  caché de configuración de 10 s y enfriamiento de alertas.
- **Alertas interactivas** persistidas (`RalphAlert`) con botones de acción,
  reclamo atómico contra procesamiento doble y resolución segura tras
  reinicios (la alerta se identifica por el mensaje que publica sus botones).
- **Sanciones automáticas acotadas** (eliminar / advertir / timeout:
  jamás baneos automáticos) integradas con los casos y la auditoría de la
  Fase 1, con actor `bot-ralph` y la regla en metadata.
- **Modo de emergencia** con captura del estado anterior y restauración que
  solo toca lo que Ralph puso.
- **bot-principal y bot-secundario eliminados** (petición expresa del
  propietario): el monorepo queda con Ralph como única aplicación; las
  pruebas del framework que dependían de ellos se reubicaron sobre Ralph y
  sobre una ruina de pruebas propia (`test/fixtures/permisos/`).

## 2. Archivos creados y modificados

Creados (framework): `packages/modules/src/guild-registry/{module,store}.ts`
(+ exportaciones en `index.ts` y re-exportación en `packages/core`).

Creados (Ralph): `src/proteccion/{tipos,texto,ventanas,detectores,motor,alertas,emergencia,casos-emergencia}.ts`,
`src/persistencia/{repositorio-alertas,repositorio-emergencia}.ts`,
`src/eventos/{mensajes,membresia}.ts`,
`src/interacciones/{alerta-handlers,proteccion-ui,proteccion-handlers}.ts`,
`src/comandos/{emergencia,alertas}.ts`, `src/esquema.ts` (auto-asegurado),
`test/{guild-registry,proteccion}.test.ts`.

Creados (pruebas del framework): `test/fixtures/permisos/{schema.prisma,provision.ts}`
(cliente y bases de prueba autoaprovisionadas para los tests de permisos).

Modificados: esquema Prisma de Ralph (+`Guild`, `RalphAlert`,
`RalphAlertCounter`, `RalphEmergency`, columna `protection`), migración
`fase2_proteccion_guild_registry` aplicada; `config.ts` (intents
privilegiados, eventos, módulo Guild Registry, permisos nuevos
`ralph.emergencia` [admin] y `ralph.alertas` [admin+moderador]);
`tipos.ts` (caso `emergencia`, `ConfigRalph.protection`);
`repositorio-config.ts` (lectura fail-safe de protección);
`dependencias.ts`; `index.ts` (asegurar esquema al arrancar); asistente
`/setup` (paso 7 de protección); `/config` (subcomando `proteccion`);
`/help` (entradas nuevas); auditoría (color/descripción `emergencia`);
`scripts/build.mjs` (genera también el cliente de pruebas del framework);
pruebas raíz reescritas/ajustadas (e2e, multi-bot, aislamiento, carga,
migraciones, estructura) y documentación actualizada.

## 3. Guild Registry: funcionamiento

Alta idempotente en `guildCreate` (crea o reactiva; `botJoinedAt` solo al
reingreso; limpia `botLeftAt`), actualización en `guildUpdate` que nunca pisa
datos válidos con valores ausentes (icono/dueño/miembros desconocidos se
conservan), salida en `guildDelete` que marca `isPresent=false` y `botLeftAt`
**sin eliminar jamás la fila**, y sincronización en `clientReady` contra los
servidores de la sesión (registra los nuevos, reingresos y marca ausentes los
presentes que ya no están, sin borrar). Verificado con PostgreSQL real
incluyendo eventos duplicados, reingresos, cambios con campos ausentes y
concurrencia (8/8 pruebas).

## 4. Activación y desactivación

`modules: [{ module: guildRegistryModule, config: { enabled: true } }]` en
`config.ts` de cada bot (Ralph lo declara explícito). Por defecto activado;
con `enabled: false` el módulo no registra listeners ni ejecuta escritura
alguna (verificado) y el bot funciona con normalidad. La configuración se
valida con el mecanismo estándar de esquemas del framework (una prueba
comprueba que `enabled: 'si'` se rechaza). No hay variables de entorno para
este ajuste.

## 5. Modelo de datos y migraciones

Migración `fase2_proteccion_guild_registry` (aditiva, no destructiva) sobre
`bot_ralph`: tabla `Guild` (fragmento documentado en docs/MIGRATIONS.md),
`RalphAlert` (+`RalphAlertCounter`, numeración secuencial transaccional por
servidor), `RalphEmergency` (estado, captura y medidas) y la columna
`protection Json` en `RalphGuildConfig` (ilegible ⇒ todo desactivado,
fail-safe verificado).

## 6. Aislamiento de bases de datos

Cada bot sigue con base propia: Ralph registra servidores en `bot_ralph`.
Verificado por dos vías reales: (1) dos instancias de Ralph arrancan
simultáneas y un registro `Guild` creado en `bot_ralph` no existe en
`bot_ralph_iso` (base aparte migrada con el mismo esquema, prueba
multi-bot); (2) las pruebas de permisos del framework usan ahora bases
autoaprovisionadas (`bot_pruebas_a/b`) con el fragmento del framework,
reemplazando la dependencia de los bots eliminados. No existe base central.

## 7. Sistemas de protección implementados

- **Anti-Spam/Anti-Flood**: flood por ventana (N mensajes en T s),
  repetición por similitud de bigramas (normalización: mayúsculas,
  diacríticos, espacios, caracteres invisibles) y flood multicanal.
- **Menciones**: @everyone/@here, exceso por mensaje y acoso al mismo
  usuario en la ventana.
- **Filtros**: palabras (coincidencia por palabra suelta — sin subcadenas
  falsas), frases, invitaciones de Discord (con códigos permitidos),
  dominios bloqueados, enlaces (solo si se bloquean, con dominios
  permitidos) y patrones regex de administrador (≤120 caracteres,
  validados al guardar; compilar en detección es a prueba de fallos).
- **Anti-Raid**: incorporaciones por ventana con umbral escalado por
  sensibilidad (baja ×1.5 / media ×1 / alta ×0.5) y proporción de cuentas
  recién creadas; severidad alta/crítica; jamás baneos automáticos.

## 8. Alertas interactivas

Embed en el canal de registros con identificador, servidor, usuario,
detector, gravedad, evidencia, regla, acción automática aplicada y estado,
más 8 botones (advertir / timeout / expulsar / banear / borrar mensaje /
ignorar / falso positivo / ver caso). Los customIds son estáticos y la
alerta se resuelve por el mensaje que los contiene (`RalphAlert.messageId`,
asociado tras enviar). Cada interacción **re-verifica autorización**
(permisos `ralph.*` del nivel del moderador en el pipeline del framework) y
la **jerarquía de la Fase 1 se comprueba antes de reclamar** (una alerta
queda pendiente si el moderador no puede ejecutar la sanción). El **reclamo
es atómico** (`pendiente → en_revision` con `updateMany` condicionado): dos
moderadores simultáneos no generan sanciones duplicadas. Estados:
pendiente / en revisión / resuelta / descartada / falso positivo. Tras un
reinicio los botones antiguos siguen resolviendo contra la base y las
interacciones sobre alertas ya procesadas reciben un mensaje seguro
(verificado con una segunda instancia de dependencias).

## 9. Sanciones automáticas

Configurables por servidor y por sistema (ninguna / eliminar / advertir /
timeout con duración). Crean `RalphCase` con `moderatorId` = Ralph,
`metadata.automatica` y la regla, y aplican la auditoría del canal de la
Fase 1. Respetan: propietario (nunca), excluidos (usuarios/roles/canales),
jerarquía real de Discord (timeout por encima del bot ⇒ «no aplicado»,
verificado), bots y webhooks. El anti-raid **jamás sanciona
automáticamente**: alerta de vigilancia y, solo si el administrador lo
configura, activación del modo de emergencia. El enfriamiento por
usuario+detector evita alertas y sanciones repetidas durante un flood
(verificado: 8 mensajes de flood ⇒ 1 alerta).

## 10. Modo de emergencia y restauración

`/emergencia activar|desactivar|estado` (permiso `ralph.emergencia`, solo
Administrador de Ralph) y activación automática opcional desde el anti-raid.
Bloquea `SendMessages` de @everyone en los canales (todos los de texto o los
indicados), opcionalmente sube el nivel de verificación, y registra caso
`emergencia` + auditoría. La **captura** guarda el valor previo por canal; la
desactivación **restaura solo lo que Ralph puso** (si el valor actual sigue
siendo el que Ralph escribió) y **respeta ediciones posteriores de
administradores** (verificado con un canal editado a mitad de emergencia).
Es idempotente (segunda desactivación: «no está activo») y evita
restauraciones duplicadas. Medida severa opcional (`expulsarNuevas`,
desactivada por defecto): expulsar incorporaciones durante la emergencia
con caso propio y jerarquía comprobada.

## 11. Seguridad y prevención de falsos positivos

- Entradas: texto normalizado (mayúsculas/diacríticos/invisibles);
  palabras por token exacto (sin bloquear subcadenas legítimas — «clase» no
  dispara «ase»); enlaces malformados ignorados sin romper el procesamiento;
  invitaciones con lista de códigos permitidos; patrones regex limitados y
  validados; límites estrictos en toda la configuración (rangos, listas
  acotadas, rechazo de claves desconocidas).
- Autorización: re-verificación por interacción en botones (pipeline del
  framework con `permissions` por botón); jerarquía re-comprobada al pulsar;
  usuarios con permisos nativos pero sin rol de Ralph siguen denegados
  (herencia de la Fase 1).
- Automatización: configuración ilegible ⇒ sistemas desactivados
  (fail-safe); enfriamiento contra avalanchas; jamás baneo automático.
- Persistencia: numeración transaccional serializable de alertas (con
  reintentos P2034), reclamo atómico, aislamiento por servidor, estados
  coherentes tras reinicio.
- Discord: toda acción automática registra el resultado real (failed si la
  API la rechaza); la publicación de la alerta en un canal caído no rompe la
  sanción ya aplicada.
- Fallo seguro verificado: timeout por encima de la jerarquía del bot ⇒
  alerta con «timeout no aplicado» y **cero** casos creados.

## 12. Pruebas ejecutadas (números reales)

- **Suite completa: 55 archivos, 455 pruebas, 455 superadas, 0 omitidas**,
  con PostgreSQL 17 y Redis 8 reales (Redis en vivo incluida la prueba de
  reconexión con binarios reales). Sin regresiones: las suites de la Fase 1
  de Ralph y del framework pasan íntegras.
- Nuevas: `guild-registry.test.ts` (8) y `proteccion.test.ts` (17) de
  Ralph; reescritas/adaptadas: e2e (módulos inline sobre Ralph + cliente
  Prisma real), multi-bot (dos instancias reales de Ralph + aislamiento con
  `bot_ralph_iso`), apps-isolation (bots inline), carga (modelo `Guild`),
  migraciones (modelos propios de Ralph), y las suites de permisos del
  framework sobre la ruina de pruebas autoaprovisionada.
- Detalle de las 17 de protección: detectores puros (5: flood/repetición/
  multicanal, similitud robusta, menciones, filtros, anti-raid), motor con
  base real (10: desactivada, flood con timeout+caso+mensaje asociado,
  excluidos/canal/propietario, filtros con eliminación, jerarquía, raid
  ±emergencia, emergencia con captura/restauración/respeto de ediciones,
  botones (descartar, retrasada, reinicio), advertir desde alerta, /config
  proteccion, setup) y fail-safe de configuración corrupta (1), más la
  verificación de 15/17 → 17/17 tras correcciones.

## 13. Build y typecheck

- `npm run build` → «Compilación completa: 1 aplicación(es)» (genera también
  el cliente de pruebas del framework).
- Typecheck (`tsc --noEmit -p tsconfig.tests.json`): **0 errores**.
- `node scripts/start.mjs --app ralph-bot --mode check` → **Resultado
  general: CORRECTO** (17 comandos, 2 listeners de eventos, 36 handlers de
  interacción, autorizador activo, `SELECT 1` real).

## 14. Compatibilidad Windows

No ejecutada en Windows en esta entrega (sin acceso a un Windows 11 real en
este entorno). Mantiene la valoración de la entrega 8: todo son scripts Node
puros multiplataforma; el auto-asegurado del esquema usa `spawnSync` con
`shell: true` (el mismo patrón que ya usaban las pruebas de migraciones, que
los scripts de Windows ejecutan igual). Queda como pendiente explícito la
verificación real en Windows 11.

## 15. Limitaciones pendientes

- **Sin token de Discord**: no se ejecutó conexión real ni sincronización de
  comandos contra Discord; los detectores se verificaron a nivel de motor
  (mensajes/incorporaciones simulados) con persistencia real. Con token, los
  intents privilegiados `MessageContent` y `GuildMembers` deben activarse en
  el portal (nota añadida a `.env.example`); sin ellos los filtros solo ven
  recuento y el anti-raid queda inerte.
- Las ventanas temporales de detección viven en el proceso (secuencial por
  diseño del event loop de discord.js): documentado; una futura
  multiplicidad de procesos de Ralph requeriría mover el estado a Redis.
- Las interacciones de botones se comprobaron a nivel de handler con
  interacciones simuladas y base real (no contra Discord).
- Las pruebas de permisos del framework provisionan `bot_pruebas_a/b`:
  requieren un rol PostgreSQL con permiso de crear bases (si no, quedan
  PENDIENTES con aviso, como el resto de sondeos de servicio).

## 16. Confirmación de criterios (1–18 de la especificación)

- [x] Guild Registry implementado en el framework y activable por bot.
- [x] Activado por defecto; desactivación sin escrituras (verificado).
- [x] Cada bot registra en su propia base (aislamiento verificado).
- [x] Los registros sobreviven a la salida (isPresent=false, fila intacta).
- [x] Actualizaciones de información funcionan (sin pisar ausentes).
- [x] Anti-Spam/Anti-Flood, menciones, filtros y anti-raid funcionan.
- [x] Alertas interactivas con estados y reclamo exclusivo.
- [x] Sanciones automáticas integradas con casos de la Fase 1.
- [x] Modo de emergencia con restauración segura de solo lo propio.
- [x] Configuración desde Discord (/config proteccion + /setup).
- [x] Pruebas de seguridad y falsos positivos ejecutadas.
- [x] Sin regresiones (455/455; Fase 1 íntegra).
- [x] Build, typecheck y pruebas correctos.
- [x] Publicado en GitHub: commit `d8790cce3c211759d534ecb097666790f15771fe`
      empujado a `main` de `omaratarama/discord-framework` (push verificado contra
      la API: 373 archivos, sin `.env`, `node_modules`, `dist` ni clientes
      generados).
- [x] Tablas auto-creadas en cada reinicio: verificado destruyendo el
      esquema completo de `bot_ralph` y reiniciando (8/8 tablas recreadas,
      check CORRECTO).
