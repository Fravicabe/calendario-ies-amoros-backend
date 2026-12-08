# Plan de implementación: Legado (backend)

**Rama**: `002-legado` | **Fecha**: 2026-12-08 | **Especificación**: [spec.md](spec.md)
**Plan del frontend**: [calendario-ies-amoros-frontend · specs/002-legado/plan.md](https://github.com/Fravicabe/calendario-ies-amoros-frontend/blob/main/specs/002-legado/plan.md)

## Resumen

Legado es un módulo nuevo (`src/modules/legacy`) de la misma API, con las mismas piezas que el calendario: Zod en toda entrada, autorización en `src/authz`, errores `{ error: { code, message } }`, historial de cambios y OpenAPI generado. No añade dependencias ni servicios: las fotos se guardan en MongoDB y los metadatos se borran con código propio.

## Contexto técnico

Igual que la especificación 001: TypeScript estricto sobre Node 24, Express 5, Mongoose 9, Zod 4, Vitest con MongoDB en memoria, Vercel Hobby y Atlas gratuito.

**Almacenamiento de fotos**: colección `legacyphotos` con el binario (`Buffer`). Con 3 fotos de unos 200 KB por objeto (el navegador las reduce), 500 objetos ocupan unos 300 MB del clúster gratuito de 512 MB. Si algún día se queda corto, se pueden mover a Vercel Blob sin cambiar el contrato, porque las fotos se sirven siempre por `GET /legacy/photos/{id}`.

**Escala**: un centro, del orden de cientos de objetos por curso académico.

## Comprobación de la constitución

| Principio | Cómo lo cumple | Estado |
| --- | --- | --- |
| I. Seguridad | Zod en toda entrada; fotos comprobadas por sus bytes (no por la extensión), sin metadatos, servidas con `nosniff` y CSP `default-src 'none'`; límites por alumno; autorización centralizada con matriz de tests. | Cumple |
| II. Privacidad | El alumnado nunca ve nombres de otros alumnos (solo la promoción); el GPS y el dispositivo de las fotos se borran; fotos de objetos no aprobados solo para su donante y quien gestiona. | Cumple |
| III. Tests y CI | Tests primero; 100 % de cobertura en `src/authz`; integración con MongoDB real en el CI. | Cumple |
| IV. Calidad | Mismas herramientas y Conventional Commits. | Cumple |
| V. Accesibilidad | En el frontend. La API da códigos de error estables. | No aplica |
| VI. Coste cero | Sin servicios nuevos. | Cumple |
| VII. La especificación manda | Cada escenario L1-L5 y cada RF-L tiene tests que lo nombran. | Cumple |

## Decisiones

- **Cursos relacionados por nombre de asignatura.** El objeto guarda el nombre de la asignatura y una clave normalizada (minúsculas, sin tildes ni espacios repetidos). Los cursos relacionados se calculan en cada consulta con las asignaturas del curso académico actual, así que sobreviven al cambio de año.
- **Promoción donante.** Se guarda al proponer: nombre del curso del donante y su curso académico («2º DAW, promoción 2025-2026»). No se guarda el curso como referencia para no depender de que siga existiendo.
- **Fotos sin metadatos.** `src/modules/legacy/image.ts` reconoce JPEG, PNG y WebP por sus primeros bytes y reconstruye el fichero sin los bloques de metadatos: en JPEG quita los segmentos APP1-APP15 y COM; en PNG conserva solo los bloques críticos y los de color; en WebP quita EXIF y XMP y limpia sus marcas en VP8X. Cualquier otro formato o fichero mal formado se rechaza. Se prueba con ficheros inventados que llevan GPS.
- **Subida.** `PUT /legacy/items/{id}/photos` con el binario en el cuerpo (`express.raw`, 1 MB), no en JSON con base64, para no inflar un 33 % el tamaño.
- **Concurrencia.** Entregar un objeto es una actualización condicional (`status: 'available'`) y la petición pasa a `fulfilled` en la misma operación lógica; si dos personas entregan a la vez, la segunda recibe 409. El límite de préstamos se comprueba al pedir y otra vez al entregar.
- **Historial.** Cada objeto lleva su historial (`history`: acción, usuario, fecha y nota), en el mismo documento, porque se lee siempre con el objeto y es corto.
- **Responsable de Legado.** Campo `legacyManager` en la cuenta del profesorado, como `headOfStudies`: lo dan y lo quitan la administración y la jefatura.

## Estructura

```text
src/modules/legacy/
├── model.ts          # LegacyItem, LegacyPhoto, LegacyRequest, LegacyLoan
├── image.ts          # reconocer formato y borrar metadatos
├── schemas.ts        # Zod de entradas y respuestas
├── items.service.ts  # proponer, editar, aprobar, rechazar, retirar, catálogo
├── loans.service.ts  # peticiones, cola, entregar, recoger, historial del alumno
├── stats.service.ts  # aviso del calendario, panel y ranking
├── routes.ts
└── openapi.ts
```

Ver [data-model.md](data-model.md), [contracts/api.md](contracts/api.md) y [tasks.md](tasks.md).
