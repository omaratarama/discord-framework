# Guía de instalación

## Requisitos previos

- **Node.js 20 o superior** (recomendado: LTS 22). Comprobar: `node -v`.
- **PostgreSQL** nativo (16/17) en ejecución en `localhost:5432`.
- **Redis** nativo en ejecución en `localhost:6379`.
- Windows 11 (el desarrollo de referencia), macOS o Linux.
- Sin Docker: PostgreSQL y Redis corren como servicios locales del sistema.

> Nota para Windows: Redis no distribuye binarios oficiales para Windows;
> `redis://localhost:6379` debe apuntar a tu instalación nativa de Redis
> (p. ej. el puerto de un Redis en WSL2 con `localhost` reenviado, o una
> alternativa nativa). Los bots funcionan igualmente sin Redis si no
> configuras `REDIS_URL`.

## Pasos

### 1. Instalar dependencias

```bash
npm install
```

npm enlaza los workspaces (`packages/*`, `apps/bots/*`) en `node_modules`,
incluidos los paquetes `@framework/*` locales. La primera compilación
descarga los motores de Prisma para tu sistema operativo.

### 2. Crear las bases de datos de cada bot

Por defecto, cada bot usa su propia base de datos:

```sql
CREATE DATABASE bot_principal;
CREATE DATABASE bot_secundario;
```

Si prefieres un único usuario de aplicación:

```sql
CREATE ROLE bot LOGIN PASSWORD 'tu-password';
CREATE DATABASE bot_principal OWNER bot;
CREATE DATABASE bot_secundario OWNER bot;
```

Nota: `prisma migrate dev` (desarrollo) usa una *shadow database* temporal;
el usuario de conexión necesita permiso `CREATEDB`, o usa el superusuario de
tu instalación local durante las migraciones.

### 3. Configurar los secretos de cada bot

```bash
cd apps/bots/ralph-bot
copy .env.example .env        # Windows
# (en macOS/Linux: cp .env.example .env)
```

Edita `.env` con tu `DISCORD_TOKEN`, `DATABASE_URL` y `REDIS_URL`. Sin
`DISCORD_TOKEN`, el bot arrancará en modo local de desarrollo.

### 4. Aplicar las migraciones de cada bot

```bash
npm run db:migrate -w ralph-bot
npm run db:migrate -w ralph-bot
```

Crea las tablas de permisos del framework en la base de cada bot (ver
`docs/MIGRATIONS.md`).

### 5. Arrancar

```bash
npm start
```

`npm start` compila (Prisma + TypeScript) y ejecuta la aplicación seleccionada.
Ver `docs/RUNNING.md`.

## Verificación de la instalación

```bash
npm run check -- --app=ralph-bot
```

Debe mostrar `Discord: CORRECTO — conexión omitida...` (o conectado si pusiste
token), los servicios configurados `CORRECTO` y `Resultado general: CORRECTO`
con código de salida 0. Sin PostgreSQL o Redis disponibles, la comprobación
falla con mensajes concretos — no se simulan conexiones exitosas.

## Solución de problemas frecuentes

| Síntoma | Causa habitual |
| --- | --- |
| `Falta la compilación de '<bot>'` | Ejecuta `npm run build` (o `npm start`) desde la raíz |
| `No se pudo conectar a PostgreSQL` | El servicio local no está en ejecución o `DATABASE_URL` es incorrecta |
| `La URL de PostgreSQL debe usar el protocolo 'postgresql://'` | `DATABASE_URL` tiene otro esquema |
| `No se pudo conectar a Redis` | El servicio local no está en ejecución o `REDIS_URL` es incorrecta |
| `DISCORD_TOKEN es obligatorio...` | Estás en `NODE_ENV=production` sin token (comportamiento esperado) |
| Prisma `P3014 shadow database` | El usuario de la URL no tiene `CREATEDB` (ver paso 2) |
