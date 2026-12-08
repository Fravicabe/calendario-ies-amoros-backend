# Revisión de seguridad: especificación 002 (Legado)

**Fecha**: 2026-12-08 · **Alcance**: `src/modules/legacy`, autorización `legacy:*` y responsables de Legado.

## Qué se comprobó

| Riesgo | Medida | Dónde |
| --- | --- | --- |
| Fotos con datos personales (GPS, dispositivo) | El navegador las reduce y las vuelve a codificar; el servidor borra los metadatos con código propio (JPEG APP1-APP15 y COM; PNG solo con bloques permitidos; WebP sin EXIF, XMP ni ICCP). | `image.ts` y sus tests (100 %) |
| Ficheros que se hacen pasar por imágenes | El formato se reconoce por sus bytes, no por la cabecera; cualquier otro se rechaza con `INVALID_IMAGE`. El cuerpo solo se acepta si es binario. | `image.ts`, `addPhoto` |
| Servir contenido activo | Las fotos se sirven con su tipo real, `nosniff` y CSP `default-src 'none'` (Helmet), y solo a quien puede ver el objeto. | `routes.ts`, `getPhoto` |
| Tamaño y número de fotos | `express.raw` con límite de 1 MB; máximo 3 por objeto con una actualización condicional (dos subidas a la vez no pasan del límite). | `routes.ts`, `addPhoto` |
| Personas en las fotos | El alumno declara `noPeopleDeclared: true`; quien gestiona revisa antes de aprobar. | `createItemBody` |
| Privacidad del alumnado (RF-L02) | El alumnado nunca recibe nombres de otros alumnos: ni donante, ni cola, ni historial. Solo la promoción y su propia posición. | `toResponses`, tests de privacidad |
| Escalada de permisos | Gestiona solo administración, jefatura, responsables de Legado y la tutoría de los cursos relacionados; el responsable lo nombran administración o jefatura. Matriz de autorización con todas las personas de prueba. | `can.ts`, `tests/authz/matrix.test.ts` |
| Carreras (doble entrega, doble petición) | Transiciones de estado condicionales (`findOneAndUpdate` con el estado esperado, `INVALID_STATUS`) e índice único parcial de peticiones pendientes. | `items.service.ts`, `loans.service.ts` |
| Inyección NoSQL | Filtros con `eq()` y actualizaciones campo a campo con `save()`; CodeQL sin alertas abiertas. | todo el módulo |
| Abusos | Límites de propuestas (5), peticiones (3) y préstamos activos (ajuste `maxActiveLoans`); topes de 10 propuestas y 15 peticiones cada 24 horas para que proponer y anular (o pedir y cancelar) sin fin no llene la base de datos; registrar sin propuesta, solo quien gestiona; un préstamo vencido bloquea pedir; saltarse la cola exige motivo y queda registrado. | `loans.service.ts` |
| Sesión y CSRF | Todas las rutas comprueban la sesión antes de leer el cuerpo y exigen CSRF en métodos que cambian datos (`security.test.ts`). | `routes.ts` |
| Estadísticas | Solo cifras agregadas; el ranking muestra solo las 3 primeras promociones y nunca las que no han donado. | `stats.service.ts` |

## Pendiente

- Validar con el profesorado los límites y los plazos (spec, «Pendiente de validar»).
- Sin correo, los avisos de devolución solo se ven dentro de la aplicación (RF-L05).
