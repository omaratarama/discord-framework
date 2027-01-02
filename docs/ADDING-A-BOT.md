# Guía para incorporar un bot nuevo

La estructura está diseñada para que un bot nuevo no obligue a tocar la raíz:
los scripts descubren las aplicaciones por la marca `framework.kind` de su
`package.json` y los workspaces usan el globo `apps/bots/*`.

Copia `apps/bots/ralph-bot` como referencia (o crea la carpeta desde cero)
ajusta estos archivos:

## 1. `package.json`

```json
{
  "name": "bot-tercero",
  "version": "0.1.0",
  "private": true,
  "description": "...",
  "main": "dist/index.js",
  "framework": { "kind": "discord-bot", "display": "Bot Tercero" },
  "scripts": {
    "start": "node dist/index.js",
    "db:generate": "prisma generate --schema prisma/schema.prisma",
    "db:migrate": "prisma migrate dev --schema prisma/schema.prisma",
    "db:migrate:deploy": "prisma migrate deploy --schema prisma/schema.prisma"
  },
  "dependencies": {
    "@framework/core": "^0.1.0",
    "@prisma/client": "^6.19.3"
  },
  "devDependencies": {
    "@types/node": "^24.19.5",
    "prisma": "^6.19.3"
  }
}
```

## 2. `tsconfig.json`

Igual a la plantilla (extiende `tsconfig.base.json`, referencia a
`../../../packages/core`, excluye `src/generated`).

## 3. `prisma/schema.prisma`

Copia la plantilla y añade **los modelos propios del bot** cuando
correspondan. El cliente se genera en `src/generated/prisma` durante
`npm run build`.

## 4. `src/env-schema.ts`

Extiende el entorno común con las variables propias del bot:

```ts
import { commonBotEnvFields, object, string } from '@framework/core';

export const envSchema = object({
  ...commonBotEnvFields(),
  CANAL_AVISOS: string({ optional: true }),
});
```

## 5. `src/config.ts`

Ajusta la definición estructural:

```ts
import { comandos } from './commands';
import { eventos } from './events';
import { handlers } from './interactions';

export const botDefinition = defineBot({
  id: 'bot-tercero',
  name: 'Bot Tercero',
  envSchema,
  intents: ['Guilds'],
  commands: comandos,
  events: eventos,
  interactionHandlers: handlers,
  commandSync: { scope: 'global' },  // o { scope: 'guild', guildId: '...' } o { scope: 'off' }
  services: ({ env, logger }): BotServices => ({ /* database/cache como en la plantilla */ }),
});
```

Mantén las convenciones de aislamiento: base de datos `bot_tercero`, prefijo
de Redis `bot-tercero:` y namespaces de customId propios por funcionalidad.

## 6. Comandos, eventos e interacciones

Organízalos por archivos bajo `src/`:

```ts
// src/commands/ping.ts
import { SlashCommandBuilder } from 'discord.js';
import { defineCommand } from '@framework/core';

export const pingCommand = defineCommand({
  name: 'ping',
  data: new SlashCommandBuilder().setName('ping').setDescription('Comprueba el bot'),
  async execute({ respond }) {
    await respond.ephemeralReply('Pong.');
  },
});

// src/events/listeners.ts
import { Events } from 'discord.js';
import { defineEvent } from '@framework/core';

export const listo = defineEvent({
  id: 'log-operatividad',
  name: Events.ClientReady,
  once: true,
  async execute([client], { logger }) {
    logger.info(`Operativo en ${client.guilds.cache.size} servidor(es).`);
  },
});

// src/interacciones/mi-boton.ts
import { defineButtonHandler, buildCustomId } from '@framework/core';

export const BOTON = buildCustomId({ namespace: 'mi-namespace', name: 'accion', version: 'v1' });
export const miBoton = defineButtonHandler({
  customId: BOTON,
  async handle({ respond }) {
    await respond.update({ content: 'Hecho.' });
  },
});
```

Agrega cada archivo a los `index.ts` de su carpeta (`commands/index.ts`,
`events/index.ts`, `interactions/index.ts`) para que `config.ts` los consuma.

## 6b. Módulos (opcional)

Puedes activar módulos reutilizables en `defineBot` con configuración propia
por bot (los de `apps/bots/*/src/modules/` son ejemplos que puedes copiar):

```ts
modules: [
  { module: holaModule, config: { interlocutor: 'tercero' } },
  { module: registroEventosModule, enabled: false },  // desactivado: no registra nada
],
```

El módulo declara `configSchema` (validado al arrancar), dependencias semver y
fases `setup/start/stop`; el bot solo aporta la config y decide si lo activa.

## 6. `.env.example` y `.env`

Copia la plantilla, cambia `DATABASE_URL` a la base de datos propia y crea
tu `.env` local con los secretos.

## Fin de la configuración

No hay nada más que registrar: `npm start` ofrecerá el bot nuevo
automáticamente y `npm run build` compilará y generará su cliente Prisma.
Añade pruebas en `test/` siguiendo las de los bots existentes y, si quieres
migraciones, ejecuta `npm run db:migrate -w bot-tercero`.

## Comprobación final

```bash
npm run build
npm run check -- --app=bot-tercero
```

El informe de salud debe mostrar los servicios del nuevo bot como `CORRECTO`.
