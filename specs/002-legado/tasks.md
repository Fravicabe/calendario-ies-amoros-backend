---
description: "Tareas del backend para la especificación 002"
---

# Tareas (backend): Legado

**Entrada**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md), [contracts/api.md](contracts/api.md)
**Tests**: obligatorios (principio III). En cada bloque, primero los tests.
**Formato**: `[ID] [P?] [Historia] Descripción`. Cada bloque es un PR contra `main`; el frontend correspondiente va después de su backend.
**Modelo recomendado**: 🅾 Opus 5.5 alto = seguridad y arquitectura · 🆂 Sonnet 5.5 medio = implementación definida.

## Bloque 1: objetos, fotos y aprobación (L1, L2, RF-L01, RF-L02)

- [x] L001 🅾 `src/modules/legacy/image.ts` y `tests/unit/legacy/image.test.ts`: reconocer JPEG, PNG y WebP por sus bytes y borrar metadatos; rechazar el resto.
- [x] L002 🅾 Autorización en `src/authz/can.ts` (acciones `legacy:*`, `legacyManager:manage`) y filas en la matriz de tests.
- [x] L003 🆂 Modelos `LegacyItem` y `LegacyPhoto`, `legacyManager` en User y rutas para nombrar responsables.
- [x] L004 🆂 Proponer, editar, aprobar, rechazar, anular y retirar, con historial; catálogo con filtros y sin nombres para el alumnado.
- [x] L005 🅾 Subir, servir y borrar fotos (`express.raw`, 1 MB, máx. 3, cabeceras seguras, visibilidad como el objeto).
- [x] L006 🆂 Tests de integración de L1/L2 y de privacidad (RF-L02) en `tests/integration/legacy-items.test.ts`.

## Bloque 2: peticiones, préstamos y devoluciones (L3, L4, RF-L03)

- [x] L007 🆂 Modelos `LegacyRequest` y `LegacyLoan`; `maxActiveLoans` en ajustes.
- [x] L008 🅾 Pedir (límites, vencidos, duplicados), cancelar y cola de espera con prioridad.
- [x] L009 🅾 Entregar (condicional, cierra peticiones si es definitiva, salto de cola con motivo) y recoger (bien o deteriorado).
- [x] L010 🆂 `GET /legacy/me`, `GET /legacy/loans` e historial del alumno.
- [x] L011 🆂 Tests de integración de L3/L4 en `tests/integration/legacy-loans.test.ts`, incluida la entrega simultánea.

## Bloque 3: calendario, panel y ranking (L5, RF-L04, RF-L05, RF-L06)

- [x] L012 🆂 `GET /legacy/summary` por curso (cursos relacionados del año actual).
- [x] L013 🆂 `GET /legacy/stats` y `GET /legacy/ranking` (solo las 3 primeras, nunca promociones sin donaciones).
- [x] L014 🆂 `GET /legacy/me` incluye el aviso de devoluciones pendientes 30 días antes de la devolución o si hay vencidos (RF-L05).
- [x] L015 🆂 Documentación: README, `contracts/api.md` al día y revisión de seguridad.

## Bloque 4: registrar objetos entregados en persona

- [x] L016 🆂 `POST /legacy/items/register` (donante opcional, disponible al momento), `GET /legacy/register/courses` y `/legacy/register/courses/{id}/students`; ranking sin objetos sin promoción. Tests en `tests/integration/legacy-register.test.ts`.
