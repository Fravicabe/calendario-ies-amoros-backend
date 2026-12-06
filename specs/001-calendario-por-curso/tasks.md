---
description: "Tareas del backend para la especificación 001"
---

# Tareas (backend): calendario compartido por curso

**Entrada**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md), [contracts/api.md](contracts/api.md), [research.md](research.md)
**Tests**: obligatorios por la constitución (principio III). En cada bloque, los tests se escriben primero y deben fallar antes de implementar.
**Formato**: `[ID] [P?] [Historia] Descripción con ruta`. `[P]` = se puede hacer en paralelo (ficheros distintos, sin dependencia). Cada tarea es una rama y un PR pequeño con Conventional Commits.
**Recomendación de modelo por tarea** (la decide el usuario): 🅾 Opus 5.5 razonamiento alto = seguridad y arquitectura · 🆂 Sonnet 5.5 razonamiento medio = implementación definida · 🅷 Haiku 5.5 razonamiento bajo = cambios mecánicos.

## Fase 1: Arranque

- [x] T001 🆂 Crear el proyecto TypeScript estricto (`package.json`, `tsconfig.json`, Node 24) y la estructura de carpetas del plan.
- [x] T002 [P] 🆂 Configurar ESLint, Prettier, Husky y commitlint (Conventional Commits).
- [x] T003 [P] 🆂 Configurar Vitest, Supertest y `mongodb-memory-server` con umbrales de cobertura (80 % global, 100 % en `src/auth` y `src/authz`) en `vitest.config.ts`.
- [x] T004 🆂 Crear `.github/workflows/ci.yml` (lint, tipos, tests con cobertura, `npm audit --audit-level=high`) y activar CodeQL, Dependency Review y Dependabot. Después, el usuario añade el check de CI al ruleset de `main`.
- [x] T005 🆂 `src/config/env.ts`: validar variables de entorno con Zod y fallar al arrancar si falta alguna; crear `.env.example` sin valores reales.
- [x] T006 🅾 `src/app.ts`, `src/server.ts` y `vercel.json`: app Express 5 exportable, Helmet con CSP estricta, manejador de errores con la forma `{ error: { code, message } }`, logger `pino` con redacción de datos sensibles.
- [x] T007 🆂 Desplegar a Vercel (proyecto del usuario) con una ruta `/api/v1/health` y variables de entorno en Vercel y Atlas. **Requiere acciones del usuario** (cuentas de Vercel y Atlas).
- [x] T008 [P] 🆂 `src/lib/db.ts`: conexión de Mongoose reutilizable entre invocaciones, con `sanitizeFilter` activado, y helper de tests con MongoDB en memoria.

**Punto de control**: `main` despliega un servicio vacío con CI en verde.

## Fase 2: Base común (bloquea todas las historias)

### Tests primero

- [x] T009 [P] 🅾 Tests de `authz` en `tests/authz/matrix.test.ts`: matriz de cada rol (administrador, profesor, tutor, profesor del curso, alumno, delegado) contra cada acción del contrato.
- [x] T010 [P] 🅾 Tests de sesiones y CSRF en `tests/integration/session.test.ts`: caducidad, inactividad, cierre global al cambiar contraseña, rechazo sin token CSRF o con `Origin` ajeno.
- [x] T011 [P] 🅾 Tests de límites de intentos y de login sin enumeración de usuarios en `tests/integration/login.test.ts`.

### Implementación

- [x] T012 [P] 🆂 Modelos Mongoose de `users`, `courses`, `subjects`, `enrollments`, `settings`, `sessions`, `invitations`, `rate_limits` con sus índices en `src/modules/*/model.ts`.
- [x] T013 🅾 `src/authz/`: función `can(actor, acción, recurso)` y derivación de roles contextuales (tutor, profesor del curso, delegado) hasta que pasen los tests T009.
- [x] T014 🅾 `src/lib/crypto.ts`, `src/modules/auth/`: Argon2id, contraseñas filtradas con Have I Been Pwned, sesiones opacas con hash y TTL, token CSRF.
- [x] T015 🅾 `src/lib/rate-limit.ts`: contadores persistentes en MongoDB para login e invitaciones.
- [x] T016 🆂 `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/password`.
- [x] T017 🆂 `src/lib/mailer.ts`: interfaz `Mailer` con implementación SMTP (Gmail) y una de pruebas; `POST /auth/activate` e invitaciones con token de un solo uso y caducidad de 7 días.
- [x] T018 🆂 `src/openapi/`: generar `openapi.json` desde los esquemas Zod y publicarlo como artefacto en CI.
- [x] T019 🆂 `npm run seed`: administrador, curso, profesor y alumnos con datos inventados (`tests/fixtures`).

**Punto de control**: un usuario invitado activa su cuenta, inicia sesión y obtiene un 404 en todo lo que no le corresponde.

## Fase 3: P4 y P7, organización del centro 🎯

**Objetivo**: la jefatura configura el centro y los profesores admiten alumnos.
**Prueba independiente**: un administrador crea curso y asignaturas, un profesor pega 30 correos y los alumnos reciben invitación; un correo de otro dominio se rechaza.

- [x] T020 [P] 🆂 [P7] Tests de contrato y de integración para `/courses`, `/subjects`, `/teachers`, `/settings` y `/settings/undo` en `tests/integration/`.
- [x] T021 [P] 🆂 [P4] Tests de `POST /courses/:id/students` (lista de hasta 100 correos, dominio `@alu.edu.gva.es`, duplicados), retirada de alumno con efecto inmediato y reenvío de invitación.
- [x] T022 🆂 [P7] `src/modules/courses`, `subjects`, `users`: alta de cursos, asignaturas multicurso, profesores y tutor; `PUT /courses/:id/delegates`.
- [x] T023 🆂 [P7] `src/modules/settings`: límites (3 exámenes por semana, 2 por día, 3 préstamos) con historial y deshacer.
- [x] T024 🆂 [P4] `src/modules/enrollments`: admisión masiva, informe por correo (enviado, rechazado, ya existe) y retirada.
- [x] T041 [P] 🆂 [P8] Tests de `school-calendar` en `tests/integration/school-calendar.test.ts`: lectura por curso académico, edición solo del administrador, deshacer, importación sin pisar fechas manuales.
- [x] T042 🆂 [P8] `src/modules/school-calendar` y `src/modules/school-calendar/official/2026-2027.ts` (en TypeScript en lugar de JSON, para que Vercel lo incluya en la función): modelo `school_calendars`, rutas del contrato y precarga con las fechas oficiales de la Comunitat Valenciana y de Villena, con su fuente enlazada. Antes de fusionar, contrastar cada fecha con la resolución oficial de la Conselleria y con el calendario del centro.

## Fase 4: P1 y P2, calendario 🎯 MVP

**Objetivo**: el profesorado publica fechas y el alumnado las ve.
**Prueba independiente**: un profesor crea un examen en su asignatura; un alumno del curso lo ve y uno de otro curso no.

- [x] T025 [P] 🆂 [P1] Tests de `GET /calendar` (rango máximo de 92 días, filtros por asignatura y tipo, visibilidad por curso) en `tests/integration/calendar.test.ts`.
- [x] T026 [P] 🆂 [P2] Tests de `POST/PATCH/DELETE /entries` para examen, entrega y evento, con permisos y borrado lógico.
- [x] T027 🆂 [P2] `src/modules/entries`: servicio, esquemas Zod y rutas; historial en `entry_history`.
- [x] T028 🆂 [P1] `src/modules/entries/calendar.ts`: consulta del calendario con los índices del modelo de datos.
- [x] T029 🆂 [P2] `GET /entries/:id/history`.

## Fase 5: P3, carga del curso

**Objetivo**: aviso de sobrecarga y vista de carga por semana.
**Prueba independiente**: con 3 exámenes en una semana, el cuarto devuelve 409 `WORKLOAD_LIMIT_EXCEEDED` y se guarda con `confirmOverload: true`.

- [x] T030 [P] 🆂 [P3] Tests de la agregación semanal y diaria y del aviso (semana ISO, cambio de año, límites cambiados desde el panel) en `tests/integration/workload.test.ts`.
- [x] T031 🆂 [P3] `src/modules/workload`: agregación y `GET /courses/:id/workload`; integrar el aviso en `POST /entries`.
- [x] T043 [P] 🆂 [P3][P8] Tests del límite de elementos por día (2 exámenes y 1 entrega al límite, un cuarto avisa), del marcador "día cargado" y de que los días no lectivos y los fines de semana no cuentan, en `tests/integration/workload.test.ts`.
- [x] T044 🆂 [P3][P8] Añadir `maxItemsPerDay` a los ajustes, la etiqueta de día cargado en la respuesta de carga y el aviso `NON_LECTIVE_DAY` en `POST /entries`.

## Fase 6: P5 y P6, notas

**Objetivo**: notas personales privadas y notas del grupo.
**Prueba independiente**: una nota personal no es visible para nadie más, ni para el administrador; una nota "solo profesorado" no la ve ningún alumno.

- [x] T032 [P] 🅾 [P5] Tests de privacidad de notas personales (autor, otros alumnos, profesorado, administración, iCal, historial) en `tests/authz/notes.test.ts`. La parte de iCal queda como `it.todo` hasta T036.
- [x] T033 [P] 🆂 [P6] Tests de notas del grupo: solo delegado o subdelegado, visibilidad, ocultar por el profesorado, exclusión del recuento de carga.
- [x] T034 🆂 [P5] Notas personales con rango de días en `src/modules/entries`.
- [x] T035 🆂 [P6] Notas del grupo y `PATCH /entries/:id` para ocultar.

## Fase 7: RF-06 y cierre

- [x] T036 [P] 🅾 Tests y feed `GET /ical/:token.ics`, `POST/DELETE /ical/token` con token en hash, revocable y sin notas del grupo "solo profesorado".
- [x] T037 🆂 Cron diario de Vercel (`CRON_SECRET`) para reenviar invitaciones pendientes y exportar copia de seguridad semanal de los datos. Hecho: cron `/cron/invitations` (reintenta los correos fallidos, 3 intentos, 50 por ejecución). Hecho: cron semanal `/cron/backup` (JSON comprimido en Vercel Blob privado, conserva las 4 últimas, sin contraseñas ni enlaces iCal).
- [x] T038 🅾 Revisión de seguridad completa: OWASP ASVS nivel 2 punto por punto, pruebas de inyección en MongoDB, cabeceras, enumeración de usuarios, ejecución de `/security-review`. Informe en `security-review.md` (`/security-review` pendiente).
- [x] T039 🆂 Prueba de carga ligera: p95 por debajo de 300 ms en `GET /calendar` con datos de un año completo. Hecho en `tests/integration/load.test.ts` (10 cursos, ~2.000 elementos; en proceso, mide la aplicación y MongoDB, no la red; imprime p50/p95/máx en el CI y falla por encima de 300 ms; además comprueba que la consulta usa el índice).
- [x] T040 [P] 🅷 Actualizar README, `quickstart.md` y `CHANGELOG` con `release-please`. Hecho: README y quickstart al día, configuración de release-please y workflow; los mensajes de commit ya son Conventional Commits (commitlint).
- [x] T045 🅾 [P7] Estadísticas del centro para la portada del panel: `GET /stats` (solo administración, `stats:read`) en `src/modules/stats`, con tests en `tests/integration/stats.test.ts` y fila en la matriz de permisos.

## Dependencias

- Fase 1 bloquea todo. Fase 2 bloquea las fases 3 a 7.
- Fases 3 y 4 son secuenciales (el calendario necesita cursos y matrículas). Las fases 5, 6 y 7 pueden ir en paralelo cuando termina la 4.
- El frontend de cada fase empieza cuando su API está fusionada en `main`.
- T041 a T044 pertenecen a las fases 3 y 5; T042 depende de T022 (cursos y años académicos) y T044 de T023 (ajustes).
- Tareas que requieren al usuario: T004 (ruleset), T007 (Vercel y Atlas) y confirmar las fechas del calendario escolar en T042.
