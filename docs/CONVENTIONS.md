# Convenciones de desarrollo

## Lenguaje y mensajes

- **Código e identificadores en inglés**; **mensajes de log y errores en
  español** (los mensajes indican la variable/campo incorrecto y enmascaran
  secretos).
- Documentación en español, en `docs/` y en los README.

## TypeScript

- **Estricto** (`tsconfig.base.json`): `strict`, `noUncheckedIndexedAccess`,
  `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`,
  `noImplicitOverride`, `forceConsistentCasingInFileNames`, `isolatedModules`.
- Prohibido: `any`, ocultar errores con `@ts-ignore`/casts indiscriminados,
  suprimir tipos. Los casts están restringidos a puntos únicos y comentados
  (p. ej. marcadores de tipos fantasma en `validation`).
- Módulos CommonJS; importaciones de Node con prefijo `node:`
  (`node:path`, `node:fs`).
- Project references (`tsc -b`): el orden de compilación sigue el grafo de
  dependencias; no compiles paquetes fuera de él.

## Reglas de dependencias

- Grafo acíclico y verificado por pruebas (`test/structure.test.ts`):
  `shared`/`validation` sin dependencias; `database`/`cache` solo de
  `shared`+`logger`; `core` depende de todos; **nadie depende de `core`**.
- Las aplicaciones solo dependen de `@framework/core` (+ su cliente Prisma).
- No introducir dependencias web en los paquetes del framework.

## Tamaño y estructura de archivos

- Objetivo habitual: **50–150 líneas**; no superar 200 sin justificación.
- Una responsabilidad por archivo; si crece, dividir por responsabilidad
  real, no artificialmente.
- Sin clases gigantes, archivos monolíticos, ni implementaciones ficticias:
  ni funciones vacías como sustituto de trabajo, ni TODO como sustituto de
  una tarea requerida.

## Nombrado

- Archivos: `kebab-case` (`bot-application.ts`, `common-bot-env.ts`).
- Tipos/interfaces: `PascalCase`; funciones y variables: `camelCase`.
- Constantes de solo lectura: `SCREAMING_SNAKE_CASE` solo para globales.
- Tests: `<tema>.test.ts` junto al paquete (`packages/<pkg>/test/`).

## Pruebas

- Vitest desde la raíz (`npm test`); las pruebas importan los paquetes por
  nombre (`@framework/core`), es decir, ejercitan `dist/` real.
- Pruebas que necesitan servicios reales: `describe.skipIf(...)` con
  sonda TCP y un aviso claro en consola cuando quedan **PENDIENTES** — nunca
  se declara como pasada una prueba no ejecutada.
- No se simulan conexiones exitosas: los servicios ausentes fallan o se
  reportan de forma explícita.
- Tipos verificados en compilación dentro de las pruebas (asignaciones
  tipadas) para la inferencia de esquemas.

## Git y artefactos

- `.gitignore`: `node_modules/`, `dist/`, `.env`, `**/src/generated/`,
  `*.tsbuildinfo`, `coverage/`.
- Nunca commitar secretos, dist ni clientes Prisma generados.
- Clientes Prisma: generados por `npm run build` en cada máquina
  (motores específicos del sistema operativo).

## Seguridad

- Secretos solo en `.env`; validación con enmascarado; credenciales jamás en
  logs ni mensajes de error.
- Migraciones manuales y por aplicación; nada destructivo automático.
