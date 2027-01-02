# Informe técnico — Ralph: corrección de autorización, /start, User Registry y estabilización integral

Fecha: 2027-01-02 · Entrega de corrección e integración sobre las fases 1 y 2.

## 1. Diagnóstico inicial

El defecto reportado era real y su causa estaba en la capa de autorización:
`ProveedorPermisosRalph` concedía nivel exclusivamente por roles internos
guardados en `RalphGuildConfig`; con `setupComplete=false` devolvía cero
concesiones, así que **nadie** podía ejecutar `/setup` — el asistente que debía
crear esa configuración. Diagnóstico confirmado con repro de unidad: el
pipeline del framework no transmitía `guild.ownerId` a la consulta de permisos
(`PermissionQuery` solo llevaba `userId`/`guildId`) y el proveedor ignoraba los
permisos nativos ya presentes en la solicitud.

Hallazgos adicionales de la auditoría integral: advertencia `DEP0190` al
arrancar (procedía de código propio: `spawnSync` con args-array + `shell:true`
en `esquema.ts`), una prueba de resiliencia que apuntaba a la base del bot
eliminado (`bot_secundario`, sin recrear tras el reciclado del entorno), y una
prueba de Fase 1 cuya premisa («el permiso nativo no concede nada») pasó a ser
incorrecta por diseño con la autoridad nativa de esta entrega.

## 2. Defectos encontrados y corregidos

1. **Autorización bloqueada en servidores nuevos** (el reporte): corregido en
   las tres capas — `InteractionAuthSource`/`PermissionQuery`/`Authorization
   Request` del framework ahora propagan `guildOwnerId` (aditivo, opcional, sin
   romper la API); `ProveedorPermisosRalph` concede `role:ralph-admin` al
   propietario y a los miembros con el permiso nativo `Administrator`
   (exactamente ese flag: `ManageGuild` o permisos sueltos no conceden nada —
   verificado); el guardado del asistente se hizo resistente a carreras (el
   primer guardado simultáneo activa; el segundo lo detecta sin duplicar el
   caso de configuración).
2. **DEP0190** en `npm start`: la única llamada con args-array + `shell:true`
   era `esquema.ts`; convertida a comando-cadena único entrecomillado
   (equivalente, multiplataforma). Verificado: **0 advertencias** tras la
   corrección (antes: 1 por arranque).
3. Prueba de resiliencia reubicada sobre la base de pruebas del framework.
4. `/help` y el resto de lecturas de nivel usan ahora la vía con autoridad
   nativa (`grantsDe` con datos de la interacción).

## 3. Autorización (cambios y garantías)

- **Propietario** (`guild.ownerId`): Administrador de Ralph siempre, comprobado
  en tiempo de ejecución (un cambio de propietario surte efecto inmediato —
  verificado; nada se persiste ni requiere `/setup` previo).
- **Administradores nativos**: permiso efectivo `Administrator` (vía
  `memberPermissions` de la interacción; el pipeline lo propaga a
  `discordPermissions`). No es `ManageGuild`.
- **Roles internos** intactos (Administrador/Moderador/Ayudante por servidor),
  coexistiendo con la autoridad nativa sin degradarse mutuamente (verificado).
- Revalidación en cada ejecución/interacción: la concesión nativa se calcula
  por interacción (nunca en caché persistente); los botones siguen pasando por
  el pipeline de permisos del framework con `permissions` por botón. Sin IDs
  confiables desde componentes: la alerta se resuelve por el mensaje que
  contiene los botones, con jerarquía re-verificada al pulsar (Fase 2).
- Un miembro normal sigue denegado en todo lo administrativo (verificado por
  el dispatcher real del framework, no solo por unidad).

## 4. Comando /start

`/start` (18.º comando, sin `permissions` declarados: decide por nivel):
- Servidor sin configurar: propietario/Administrador nativo → arranca el
  MISMO asistente que `/setup` (función compartida `arrancarAsistente`,
  cero lógica duplicada; configuración incompleta se continúa sin duplicar
  filas — verificado); miembro normal → aviso de pedirlo al propietario.
- Configurado: niveles de Ralph (ayudante+) ven el resumen de estado
  (configuración, roles, protección por sistema, emergencia, alertas,
  opciones); sin nivel → explicación pública sin datos administrativos
  (verificado: no expone contadores ni roles).
- Sin servidor (DM): respuesta correcta. Integrado en `/help` (nivel «todos»)
  y en el registro de comandos.

## 5. User Registry (diseño y verificación)

- Módulo reutilizable `user-registry` del framework
  (`packages/modules/src/user-registry/`): **desactivado por defecto**
  (`enabled: false`; validado por `s.object`), activable por instancia en
  `modules` de `config.ts` — Ralph lo activa explícitamente. Desactivado:
  cero listeners y cero escrituras (verificado como condición crítica, y el
  default también se verificó sin configuración).
- Modelo: `User` (registro principal único por usuario — username,
  globalName, discriminator, avatar, isBot, fechas de observación) y
  `UserGuild` (pertenencia con nickname, joinedAt, isPresent, historial);
  `@@id([userId, guildId])`, índices por servidor y usuario. La información
  global NO se duplica por pertenencia.
- Eventos: `guildMemberAdd` (usuario global + pertenencia, idempotente),
  `guildMemberRemove` (pertenencia inactiva; registro global intacto),
  `guildMemberUpdate` y `userUpdate` (solo campos cambiados, sin pisar
  valores ausentes — verificado), sincronización por servidor en
  `clientReady` (miembros presentes actualizados; activas que ya no están,
  marcadas sin borrar).
- Fiabilidad: upserts idempotentes; eventos concurrentes del mismo usuario
  sin duplicados ni carreras (verificado); persistencia tras reinicio
  (verificado); errores de persistencia quedan registrados con contexto.
- Aislamiento: en la base propia del bot; verificado que un usuario de
  `bot_ralph` no existe en `bot_ralph_iso` (base aparte con el mismo
  esquema). Datos exclusivamente públicos de perfil de Discord (nada de
  mensajes, IPs o correos).
- Convivencia con `guild-registry`: las cuatro combinaciones verificadas
  (ambos, solo guild, solo user, ninguno) sin dependencias entre módulos.
- Migración `user_registry` aplicada (aditiva) e integrada con el
  auto-asegurado del arranque.

## 6. Pruebas ejecutadas (números reales)

- **Suite completa: 57 archivos, 483 pruebas, 483 superadas, 0 omitidas**,
  PostgreSQL 17.12 y Redis 8.0.2 reales (re-provisionados en esta sesión tras
  el reciclado del entorno). Nuevas: `autoridad-nativa.test.ts` (13) y
  `user-registry.test.ts` (15). Sin eliminar pruebas: las dos que cambiaron
  lo hicieron por corrección de premisa/reubicación documentada arriba.
- Build completo («1 aplicación(es)») y **typecheck 0 errores**.
- `--app ralph-bot --mode check` → CORRECTO con 18 comandos, ambos módulos de
  registro activos y modelos accesibles; arranque sin advertencias DEP0190.
- Bots eliminados: `apps/` solo contiene `ralph-bot` (verificado).

## 7. Compatibilidad con Windows

No ejecutada en Windows 11 real en este entorno (limitación explícita). Lo
verificado: la corrección DEP0190 usa comandos-cadena con rutas
entrecomilladas (compatible PowerShell/CMD, mismo patrón que ya funcionaba en
los scripts existentes); ningún script nuevo introduce sintaxis shell
específica de POSIX. Sigue pendiente la verificación real en Windows.

## 8. Limitaciones reales pendientes

- Sin token de Discord: no se probó conexión real al gateway ni comandos
  contra Discord (las interacciones se verifican con el pipeline real del
  framework sobre interacciones simuladas y PostgreSQL real). Con token,
  activar los intents privilegiados `MessageContent` y `GuildMembers` en el
  portal (nota en `.env.example`).
- La autoridad nativa usa los datos de la interacción (discord.js los
  proporciona en interacciones de servidor); fuera de interacción (p. ej.
  lecturas internas sin contexto) el nivel por roles internos sigue siendo la
  vía (documentado en el proveedor).
- Verificación real en Windows 11/PowerShell pendiente (arriba).

## 9. Archivos principales modificados

Framework: `packages/interactions/src/authorization.ts` (fuente con
`guildOwnerId`), `packages/permissions/src/types.ts` + `manager.ts`
(propagación), `packages/modules/src/user-registry/{module,store}.ts` (+
exportaciones en `modules` y `core`).

Ralph: `proveedor-permisos.ts` (autoridad nativa + `grantsDe`),
`comandos/{start,setup,help}.ts` (start nuevo, asistente compartido, nivel
con autoridad nativa), `interacciones/asistente.ts` (guardado race-safe +
aviso), `prisma/schema.prisma` (+`User`, `UserGuild`, migración
`user_registry`), `config.ts` (módulo activado), `esquema.ts` (DEP0190).

Pruebas: `autoridad-nativa.test.ts` y `user-registry.test.ts` nuevas;
`configuracion.test.ts` (premisa nativa), `resiliencia.test.ts` (base),
`comandos.test.ts` (registro de 18). Docs: README, PACKAGES, MIGRATIONS, APPS.

## 10. Publicación

Commit `b2552e84936029c6923fd129995ba5ded6f86462` empujado a `main` de
`github.com/omaratarama/discord-framework` (push verificado contra la API:
HEAD remoto coincide; autor del commit `omaratarama
<363229610+omaratarama@users.noreply.github.com>`, sin líneas de co-autor).
28 archivos en el commit, sin `.env`, `node_modules`, `dist` ni clientes
generados. Informe en `docs/reports/ralph/`.
