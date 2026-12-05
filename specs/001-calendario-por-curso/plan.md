# Plan de implementación: calendario compartido por curso (backend)

**Rama**: `001-calendario-por-curso` | **Fecha**: 2026-12-05 | **Especificación**: [spec.md](spec.md)
**Plan del frontend**: [calendario-ies-amoros-frontend · plan.md](https://github.com/Fravicabe/calendario-ies-amoros-frontend/blob/001-calendario-por-curso/specs/001-calendario-por-curso/plan.md)

## Resumen

API REST en Node.js y Express 5, escrita en TypeScript estricto, con MongoDB Atlas como base de datos y desplegada como una única función en Vercel. El frontend React se sirve desde otro proyecto de Vercel y reenvía `/api/*` al backend, de modo que el navegador solo habla con un dominio y las cookies de sesión son de primera parte. La autorización vive en un único módulo de políticas con cobertura de tests del 100 %. Las decisiones y sus alternativas están en [research.md](research.md).

## Arquitectura

```mermaid
flowchart LR
    U[Navegador o móvil] -->|HTTPS, un solo dominio| F[Frontend React<br/>Vercel, estático]
    F -->|rewrite /api/*| B[API Express 5<br/>Vercel Function]
    B --> M[(MongoDB Atlas<br/>clúster gratuito)]
    B --> E[Servicio de correo<br/>invitaciones]
    C[Vercel Cron diario] --> B
    K[Calendario externo<br/>Google u Outlook] -->|enlace iCal con token| F
```

## Contexto técnico

**Lenguaje/versión**: TypeScript en modo `strict` sobre Node.js 24 LTS. La versión exacta de TypeScript se fija en la tarea de arranque, eligiendo la más reciente compatible con `typescript-eslint`.
**Dependencias principales**: Express 5, Mongoose 9, Zod 4, `@asteasolutions/zod-to-openapi`, `@node-rs/argon2`, `helmet`, `express-rate-limit` con almacén propio en MongoDB, `pino`.
**Almacenamiento**: MongoDB Atlas, clúster gratuito (0,5 GB, 500 conexiones, 100 operaciones por segundo).
**Tests**: Vitest, Supertest y `mongodb-memory-server` (MongoDB real en memoria). Cobertura con `@vitest/coverage-v8`.
**Plataforma**: Vercel Hobby, Express como función única con Fluid compute.
**Tipo de proyecto**: servicio web (API REST JSON).
**Objetivos de rendimiento**: p95 por debajo de 300 ms en lecturas del calendario de un curso; arranque en frío por debajo de 1 s.
**Restricciones**: coste cero; sin estado en memoria entre peticiones (todo estado compartido, como límites de intentos, va a MongoDB); zona horaria del centro Europe/Madrid.
**Escala**: un centro, del orden de 50 profesores, 600 alumnos y 30 cursos por año académico.

## Comprobación de la constitución

| Principio | Cómo lo cumple este plan | Estado |
| --- | --- | --- |
| I. Seguridad | Sesiones opacas en cookie `__Host-` con `HttpOnly`, `Secure` y `SameSite=Lax`; CSRF con token sincronizado y verificación de `Origin`; Argon2id; Zod en toda entrada y `sanitizeFilter` en Mongoose; Helmet; límites de intentos persistentes; contraseñas filtradas rechazadas con la API de Have I Been Pwned. | Cumple |
| II. Privacidad | Solo se guardan nombre, correo, rol, cursos y asignaturas. Logs con `pino` y redacción de datos sensibles. Notas personales solo accesibles por su autor. Datos inventados en tests y semillas. | Cumple |
| III. Tests y CI | TDD por tarea; cobertura global mínima del 80 % y del 100 % en `src/auth` y `src/authz`; CI obligatorio en `main` mediante ruleset. | Cumple |
| IV. Calidad | TypeScript estricto, ESLint y Prettier, Conventional Commits, `release-please` para versiones y `CHANGELOG`. | Cumple |
| V. Accesibilidad | Corresponde al frontend; la API devuelve códigos de error estables para que la interfaz los traduzca. | No aplica |
| VI. Coste cero | Vercel Hobby, Atlas gratuito y correo en plan gratuito. Ver la pregunta abierta sobre el correo. | Cumple con una pregunta abierta |
| VII. La especificación manda | Cada requisito RF y escenario tiene al menos un test que lo nombra. | Cumple |

## Seguridad en detalle

- **Autenticación.** Invitación con token aleatorio de 32 bytes, guardado como hash SHA-256, de un solo uso y válido 7 días. Al activar la cuenta, el alumno elige una contraseña de al menos 12 caracteres que no figure en filtraciones conocidas. Hash con Argon2id (19 MiB de memoria, 2 iteraciones, paralelismo 1, valores mínimos de OWASP).
- **Sesiones.** Token opaco de 256 bits en la cookie `__Host-sid`, guardado como hash en la colección `sessions` con índice TTL. Alumnado: caducidad absoluta de 30 días y 7 días de inactividad. Profesorado y administración: 12 horas absolutas y 30 minutos de inactividad, como pide ASVS nivel 2. Al cambiar la contraseña o el rol se cierran todas las sesiones del usuario.
- **CSRF.** Token por sesión enviado en la cabecera `X-CSRF-Token` en toda petición que modifica datos, más comprobación de que `Origin` coincide con el dominio del frontend.
- **Límites de intentos.** Login: 5 fallos por cuenta y 20 por IP cada 15 minutos. Invitaciones: 200 por profesor y día. Los contadores viven en MongoDB porque cada invocación de la función puede ejecutarse en una instancia distinta.
- **Autorización.** Una función `can(actor, acción, recurso)` en `src/authz` decide todo acceso. Las rutas no consultan roles por su cuenta. Una matriz de tests recorre cada rol contra cada acción.
- **Respuestas.** Errores con forma única `{ error: { code, message } }`, sin trazas ni detalles internos. Un usuario sin acceso a un recurso recibe 404, no 403, para no revelar que existe.
- **Cabeceras.** Helmet con CSP `default-src 'none'` en la API, HSTS y `X-Content-Type-Options`. El backend no habilita CORS: solo se llama a través del rewrite del frontend.
- **Secretos.** Variables de entorno validadas con Zod al arrancar; si falta una, la función no arranca. Plantilla en `.env.example` sin valores reales.

## Estructura del proyecto

### Documentación de esta funcionalidad

```text
specs/001-calendario-por-curso/
├── spec.md
├── plan.md           # este fichero
├── research.md       # decisiones técnicas y alternativas
├── data-model.md     # colecciones, índices y reglas
├── quickstart.md     # cómo arrancarlo en local y probarlo
├── contracts/
│   └── api.md        # endpoints y permisos
└── tasks.md          # lo genera /speckit-tasks tras aprobar este plan
```

### Código fuente

```text
src/
├── app.ts                  # crea y exporta la app Express (entrada de Vercel)
├── server.ts               # arranque local con app.listen
├── config/env.ts           # variables de entorno validadas con Zod
├── authz/                  # políticas de acceso: can(actor, acción, recurso)
├── modules/
│   ├── auth/               # login, logout, sesiones, invitaciones, activación
│   ├── users/
│   ├── courses/            # cursos, tutoría, delegados
│   ├── subjects/           # asignaturas y profesorado asignado
│   ├── enrollments/        # matrículas
│   ├── entries/            # exámenes, entregas, eventos y notas
│   ├── workload/           # vista de carga y avisos de sobrecarga
│   ├── settings/           # límites configurables por el administrador
│   └── ical/               # feed iCal con token
├── lib/                    # db, logger, mailer, crypto, rate-limit, errores
└── openapi/                # generación de openapi.json a partir de Zod
tests/
├── unit/
├── integration/            # API completa con Supertest y MongoDB en memoria
├── authz/                  # matriz rol x acción
└── fixtures/               # datos inventados
```

Cada módulo contiene `routes.ts`, `schemas.ts` (Zod), `service.ts` y `model.ts` (Mongoose).

**Decisión de estructura**: repositorio de un solo proyecto, separado del frontend por decisión del usuario. El contrato entre ambos es `openapi.json`, generado en CI y publicado como artefacto de cada versión.

## Integración continua y protección de `main`

- **Workflow `ci.yml`** en cada PR y en `main`: `npm ci`, lint, comprobación de tipos, tests con cobertura y umbrales, `npm audit --audit-level=high` y generación de `openapi.json`.
- **CodeQL** con la configuración por defecto de GitHub y **Dependency Review** en los PR.
- **Dependabot** semanal para npm y GitHub Actions.
- **Ruleset de `main`**: obligatorio pasar por PR, los checks de CI en verde y la rama al día; sin force push ni borrado. No se exige aprobación de otra persona porque GitHub no deja aprobar tu propio PR y el proyecto tiene un único desarrollador; la revisión se hace igualmente antes de fusionar.
- **Despliegue**: Vercel crea un despliegue de prueba por PR y despliega a producción al fusionar en `main`.

## Fases de implementación

1. **Arranque**: proyecto TypeScript, lint, tests, CI, ruleset y despliegue vacío en Vercel.
2. **Autenticación y permisos**: usuarios, invitaciones, activación, login, sesiones, CSRF, límites de intentos y matriz de autorización.
3. **Organización del centro**: cursos, asignaturas, profesorado, tutores, delegados y matrículas (P4, P7).
4. **Calendario**: entradas de examen, entrega y evento con historial de cambios (P1, P2).
5. **Carga del curso**: agregación semanal y aviso de sobrecarga con límites configurables (P3).
6. **Notas**: personales y del grupo (P5, P6).
7. **iCal** (RF-06) y cierre: rendimiento, revisión de seguridad completa y documentación.

## Preguntas abiertas

1. **Correo de las invitaciones.** Los servicios gratuitos como Resend solo envían a cualquier destinatario si se verifica un dominio propio, y un dominio cuesta unos 10 € al año. Propuesta: empezar con una cuenta de Gmail dedicada al proyecto y envío SMTP con contraseña de aplicación (gratis, con un límite diario de Gmail del orden de cientos de correos, a confirmar), y pasar a un dominio propio si el centro cede un subdominio. Mientras tanto, el profesor también podrá copiar el enlace de invitación o mostrar un código QR.
2. **Duración de las sesiones del alumnado.** Propuesta: 30 días con 7 de inactividad, para que no tengan que entrar cada día desde el móvil. Es más permisivo que ASVS nivel 2, que pide 12 horas; se aplica solo al alumnado, que no puede modificar datos de otros.

## Seguimiento de complejidad

| Elemento | Por qué hace falta | Alternativa más simple descartada |
| --- | --- | --- |
| Almacén propio de límites de intentos en MongoDB | En Vercel cada petición puede ir a una instancia distinta, así que un contador en memoria no protege. | `express-rate-limit` con memoria: no funciona en serverless. `rate-limit-mongo`: sin mantenimiento desde 2022. |
| Rewrite del frontend al backend | Safari y Firefox bloquean por defecto las cookies de terceros, así que la cookie de sesión debe ser del mismo dominio que la web. | Cookies `SameSite=None` entre dominios: fallarían en iPhone y Firefox. Token en `localStorage`: expuesto a XSS. |
