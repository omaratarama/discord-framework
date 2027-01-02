# Guía de inicio: de cero a un bot en marcha

El flujo normal documentado no requiere compilaciones manuales: `npm start`
compila y ejecuta. Detalles por paso en INSTALL/CONFIGURATION/ADDING-A-BOT.

## 1. Requisitos

- **Node.js ≥ 20** (recomendado LTS 22+).
- **PostgreSQL** nativo (16/17) en `localhost:5432`.
- **Redis** nativo en `localhost:6379`.
- Windows 11, macOS o Linux; sin Docker/WSL/servicios externos de pago.

## 2. Instalar

```bash
git clone <repositorio> discord-framework && cd discord-framework
npm install        # npm Workspaces resuelve los paquetes @framework/*
```

## 3. Preparar la base de datos

Crea la base del bot y un usuario con permisos (ejemplo psql como
administrador local):

```sql
CREATE ROLE bot LOGIN PASSWORD 'bot';
CREATE DATABASE bot_principal OWNER bot;
```

(Para `migrate dev` el usuario necesita `CREATEDB`: la shadow database. En
despliegue basta `migrate deploy`, aditivo y seguro.)

## 4. Configurar secretos

```bash
cp apps/bots/ralph-bot/.env.example apps/bots/ralph-bot/.env
```

Completa `DATABASE_URL` (base propia por bot), `REDIS_URL` y, si quieres
conexión real, `DISCORD_TOKEN`. **Sin token el bot arranca en modo local**:
valida config, componentes e infraestructura sin conectarse a Discord y sin
simular ninguna conexión.

## 5. Migraciones (explícitas, nunca automáticas)

```bash
npm run db:migrate -w ralph-bot         # crea/aplica migraciones
npm run db:migrate:status -w ralph-bot   # estado del historial
```

El arranque **nunca** ejecuta migraciones ni operaciones destructivas.

## 6. Ejecutar

```bash
npm start                          # compila, selecciona bot, arranca
npm start -- --app=ralph-bot   # bot concreto
npm run check -- --app=ralph-bot  # salud (services + planificador)
```

Apagado con `Ctrl+C` (SIGINT/SIGTERM): Discord → módulos → planificador y
límites → servicios, en orden inverso, sin temporizadores huérfanos.

## 7. Hacerlo tuyo

- Ajusta `apps/bots/ralph-bot/src/config.ts` (identidad, comandos,
  eventos, permisos, módulos, tareas, límites) y su `env-schema.ts`.
- Crea un bot nuevo siguiendo [ADDING-A-BOT.md](ADDING-A-BOT.md).
- Desarrolla módulos reutilizables con [MODULES.md](MODULES.md).
- Amplía el esquema Prisma con [MIGRATIONS.md](MIGRATIONS.md).

## Diagnóstico rápido

| Síntoma | Causa habitual |
| --- | --- |
| `ConfigValidationError` | variable mal definida en `.env` (mensaje con campo y motivo) |
| `No se pudo conectar a PostgreSQL/Redis` | servicios caídos o URL incorrecta (sin éxito simulado) |
| `npm run check` FALLO | el informe nombra el servicio exacto y su detalle |
| `DISCORD_TOKEN es obligatorio` | producción (`NODE_ENV=production`) sin token (fail fast) |
