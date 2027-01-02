# Migraciones y evolución del esquema

Cada bot es dueño de su historial de migraciones Prisma, en
`apps/bots/<bot>/prisma/migrations`. La base de datos por defecto también es
propia del bot (`DATABASE_URL` distinta). El arranque **nunca** ejecuta
migraciones: se hacen de forma explícita.

## Comandos por bot

```bash
npm run db:migrate -w ralph-bot        # desarrollo: crea/aplica migraciones
npm run db:migrate:deploy -w ralph-bot # despliegue: solo aplica pendientes
npm run db:migrate:status -w ralph-bot # estado del historial
npm run db:generate -w ralph-bot       # regenerar el cliente Prisma
```

`migrate dev` usa una *shadow database* temporal: el usuario de la URL necesita
permiso `CREATEDB` (o usa el superusuario local durante el desarrollo).

## Ciclo de trabajo

1. Edita `apps/bots/<bot>/prisma/schema.prisma`.
2. `npm run db:migrate -w <bot>`: Prisma genera `migrations/<fecha>_<nombre>/migration.sql`
   y lo aplica. Revisa el SQL generado antes de confirmar (el historial es
   verificable: cada carpeta es inmutable una vez aplicada).
3. El cliente se regenera solo (`migrate dev` lo invoca; `npm run build` también
   cuando el esquema cambia).

## Reglas obligatorias

- Nunca se ejecutan migraciones al iniciar el bot (ni `npm start` ni `runBot`).
- Nada destructivo automático: sin `migrate reset`, sin `db push` permanente.
- No se editan migraciones ya aplicadas: correcciones = nueva migración.
- `migrate deploy` es aditivo y seguro: aplica solo las pendientes.
- Recuperación ante error: `migrate status` marca la migración fallida; con
  `migrate resolve --rolled-back <nombre>` se descara y se reaplica, o se
  corrige con una nueva migración. Nunca se borran datos para "resolver".

## Fragmento de permisos del framework

Los modelos que soportan el proveedor persistente de permisos (ver
`docs/PACKAGES.md`) están en el esquema de cada bot:

```prisma
model FrameworkRole {
  id       String   @id
  priority Int      @default(0)
  grants   Json
  inherits String[] @default([])
}

model FrameworkRoleAssignment {
  id      String  @id
  userId  String
  guildId String?
  roleId  String

  @@unique([userId, roleId, guildId])
}

model FrameworkUserGrant {
  id         String  @id
  userId     String
  guildId    String?
  permission String
  allowed    Boolean
}
```

Los módulos de negocio añadirán sus modelos junto a estos, en el mismo esquema
del bot.

## Fragmento Guild del Guild Registry

El módulo `guild-registry` del framework (ver `docs/PACKAGES.md`) requiere el
modelo `Guild` en el esquema del bot que lo activa:

```prisma
model Guild {
  id              String    @id
  name            String
  icon            String?
  ownerId         String?
  memberCount     Int?
  createdAtDiscord DateTime?
  firstSeenAt     DateTime  @default(now())
  lastSeenAt      DateTime  @default(now())
  botJoinedAt     DateTime?
  botLeftAt       DateTime?
  isPresent       Boolean   @default(true)
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  @@index([isPresent])
}
```

Ralph lo incluye desde su migración `fase2_proteccion_guild_registry`. Las
pruebas del framework que necesitan estos modelos usan la ruina de pruebas de
`test/fixtures/permisos/` (bases `bot_pruebas_a`/`bot_pruebas_b`, provisión
automática e idempotente).

## Fragmento User / UserGuild del User Registry

El módulo `user-registry` (desactivado por defecto) requiere estos modelos
en el esquema del bot que lo activa:

```prisma
model User {
  id            String   @id
  username      String?
  globalName    String?
  discriminator String?
  avatar        String?
  isBot         Boolean  @default(false)
  firstSeenAt   DateTime @default(now())
  lastSeenAt    DateTime @default(now())
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  pertenencias UserGuild[]

  @@index([lastSeenAt])
}

model UserGuild {
  userId          String    @id
  guildId         String
  nickname        String?
  joinedAtDiscord DateTime?
  firstSeenAt     DateTime  @default(now())
  lastSeenAt      DateTime  @default(now())
  isPresent       Boolean   @default(true)
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  user User @relation(fields: [userId], references: [id])

  @@id([userId, guildId])
  @@index([guildId, isPresent])
  @@index([userId, isPresent])
}
```

Ralph lo incluye desde su migración `user_registry`.

## Auto-asegurado del esquema al arrancar

Ralph aplica `prisma migrate deploy` en cada arranque antes de iniciar los
servicios (ver `apps/bots/ralph-bot/src/esquema.ts`): las tablas que falten se
crean de forma aditiva e idempotente, y si la migración falla el bot no
arranca con un esquema incierto (fail-safe). Verificado destruyendo el
esquema completo de `bot_ralph` y reiniciando: las 8 tablas se recrearon y el
modo check terminó CORRECTO.

## Compartir una base de datos (esquemas separados)

Configuración explícita: mismo `DATABASE_URL` en varios bots + `DATABASE_SCHEMA`
distinto por bot (o `?schema=bot_x` en la URL). El framework añade el esquema
a la conexión (ver `appendSchemaToPostgresUrl`).

Verificado con migraciones reales sobre una base compartida:

- `migrate dev` con `?schema=bot_principal` crea las tablas y el historial
  `_prisma_migrations` **en ese esquema**; igual para `bot_secundario`.
- Un rol insertado con el `search_path` de `bot_principal` es invisible con el
  de `bot_secundario` (verificado con consultas reales).
- Limitaciones documentadas: Prisma aplica las migraciones al esquema de la
  URL; `pg_dump`/roles de PostgreSQL operan a nivel de base salvo que se
  indique el esquema; el aislamiento depende de que cada bot use siempre su
  `DATABASE_SCHEMA`. El runtime del framework lo aplica automáticamente.

`guildId` **no** es una partición obligatoria: los módulos deciden sus propios
ámbitos de almacenamiento (las asignaciones de permisos ofrecen ámbito por
servidor opcionalmente).

## Contrato de modelos para futuros módulos de negocio

Verificado en la entrega 7 (dos bots reales arrancados a la vez, bases físicas
distintas, aislamiento de datos comprobado con un rol visible solo en su base),
el contrato que debe seguir cualquier módulo de negocio con Prisma es:

1. **Un módulo no tiene esquema propio**: sus modelos viven en el
   `schema.prisma` del bot que lo activa (los módulos son reutilizables entre
   bots; la persistencia pertenece al bot). El módulo declara qué necesita
   (p. ej. en su `description`) y el bot incorpora los modelos a su esquema.
2. **Prefijo por dominio en los nombres de modelos y tablas** para evitar
   colisiones dentro de un mismo esquema: `EconomyAccount`,
   `XpMember`, `StoreItem`… Los del framework usan el prefijo `Framework*`;
   nunca se duplican porque cada bot regenera su cliente desde su propio
   esquema (`output` explícito en `src/generated/prisma`, sin colisión de
   `node_modules`).
3. **Migración por cambio, en el historial del bot**:
   `npm run db:migrate -w <bot>`; nunca `db push`, nunca migraciones
   automáticas al arrancar, nunca editar migraciones aplicadas.
4. **Acceso siempre por el contexto del módulo**: `database` del
   `ModuleContext` (el `DatabaseService` del bot) y `RepositoryBase`
   (`current()` respeta la transacción activa propagada por
   `AsyncLocalStorage`; verificada bajo concurrencia: 20 transacciones
   paralelas × 5 inserciones = 100 filas exactas, sin mezclar contextos).
5. **Coordinación entre bots**: base propia por defecto; base compartida solo
   con `DATABASE_SCHEMA` distinto por bot (arriba). Los modelos del módulo en
   cada esquema quedan aislados como todo lo demás.
6. **Siembra de datos**: idempotente y bajo transacción (como hace el
   proveedor persistente de permisos con `seed`), nunca en el arranque
   automático del bot sin control.
