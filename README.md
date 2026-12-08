# Calendario IES Hermanos Amorós · Backend

API en Node.js del calendario interactivo por curso y de Legado (préstamo solidario de material) del IES Hermanos Amorós.

> Estado: calendario completo ([tareas 001](specs/001-calendario-por-curso/tasks.md)) y Legado completo en el backend ([tareas 002](specs/002-legado/tasks.md)).

## Repositorios

| Repositorio                                                                                   | Contenido                                                            |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [calendario-ies-amoros-backend](https://github.com/Fravicabe/calendario-ies-amoros-backend)   | API Node.js, MongoDB y contrato OpenAPI (fuente de verdad de la API) |
| [calendario-ies-amoros-frontend](https://github.com/Fravicabe/calendario-ies-amoros-frontend) | Aplicación web React                                                 |

## Cómo trabajamos: spec-driven development

Usamos [GitHub Spec Kit](https://github.com/github/spec-kit). Antes de programar se escribe y aprueba un documento por paso:

1. **Constitución** (`.specify/memory/constitution.md`): principios no negociables.
2. **Especificación** (`specs/NNN-nombre/spec.md`): qué hace la aplicación y por qué.
3. **Aclaración**: se resuelven las dudas de la especificación.
4. **Plan técnico** (`specs/NNN-nombre/plan.md`): arquitectura, datos y despliegue.
5. **Tareas** (`specs/NNN-nombre/tasks.md`): el plan en tareas pequeñas, tests primero.
6. **Implementación**: una rama y un PR por tarea, con CI obligatorio.

Con Claude Code, cada paso es una skill: `/speckit-constitution`, `/speckit-specify`, `/speckit-clarify`, `/speckit-plan`, `/speckit-tasks`, `/speckit-implement`.

La constitución y las especificaciones son idénticas en los dos repositorios; un cambio en ellas se hace en ambos con PRs enlazados.

## Especificaciones

- [001 · Calendario compartido por curso](specs/001-calendario-por-curso/spec.md)
- [002 · Legado](specs/002-legado/spec.md): préstamo y donación de material entre promociones (pendiente de validar con el profesorado). Contrato en [contracts/api.md](specs/002-legado/contracts/api.md) y revisión de seguridad en [security-review.md](specs/002-legado/security-review.md).

## Desarrollo local

1. Node.js 24 (ver `.nvmrc`), `npm ci`, y MongoDB en local (o Docker: `docker run -d -p 27017:27017 mongo`). Los tests de integración usan MongoDB en memoria: no hace falta instalarlo para `npm test`.
2. Copia `.env.example` a `.env` y rellena los secretos.
3. `npm run seed` carga un centro **inventado** (administración, profesorado, cursos y alumnado de prueba) y muestra la contraseña de las cuentas. Solo funciona contra una base de datos en `localhost`: se niega a ejecutarse contra Atlas o producción.
4. `npm run dev` arranca la API en `http://localhost:3000`.
5. `npm run openapi` genera el contrato `openapi.json`.

## Versiones y registro de cambios

Las versiones y el [CHANGELOG](CHANGELOG.md) los genera [release-please](https://github.com/googleapis/release-please) a partir de los mensajes de commit ([Conventional Commits](https://www.conventionalcommits.org/), que comprueba commitlint en cada commit).

## Licencia

Código visible públicamente, pero **todos los derechos reservados**. No se permite copiarlo, reutilizarlo ni desplegarlo sin permiso. Consulta [LICENSE](LICENSE).
