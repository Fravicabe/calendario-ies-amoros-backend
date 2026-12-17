# Contrato de la API: especificación 001

Este documento es la referencia legible. El contrato máquina es `openapi.json`, generado desde los esquemas Zod en cada build; si discrepan, se corrige en el mismo PR.

Convenciones: JSON en UTF-8; todas las rutas bajo `/api/v1`; las peticiones que modifican datos llevan la cabecera `X-CSRF-Token`; errores con la forma `{ "error": { "code": "COURSE_NOT_FOUND", "message": "..." } }`; listas paginadas con `?cursor=` y `?limit=` (máximo 100).

Leyenda de permisos: **A** administración o jefatura de estudios (P9: la jefatura cuenta además como PC y T en todos los cursos), **P** profesor, **T** tutor del curso, **PC** profesor que imparte en el curso, **AL** alumno matriculado, **D** delegado o subdelegado del curso, **Yo** el propio usuario.

## Autenticación

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| POST | `/auth/login` | Público | Inicia sesión. Responde igual si el correo no existe o la contraseña falla. |
| POST | `/auth/logout` | Yo | Cierra la sesión actual. |
| GET | `/auth/me` | Yo | Usuario actual, sus cursos y el token CSRF. |
| POST | `/auth/activate` | Público con token | Activa una invitación fijando la contraseña y, opcionalmente, el nombre real (`name`). |
| POST | `/auth/password` | Yo | Cambia la contraseña y cierra las demás sesiones. |
| GET | `/auth/2fa` | Yo | Estado de la verificación en dos pasos (activada y códigos de recuperación que quedan). |
| POST | `/auth/2fa/setup` | Yo (personal) | Con la contraseña actual, crea una clave TOTP pendiente y devuelve el enlace `otpauth://`. |
| POST | `/auth/2fa/enable` | Yo (personal) | Confirma un código de 6 dígitos, activa el doble factor y devuelve 8 códigos de recuperación. |
| POST | `/auth/2fa/disable` | Yo | Con la contraseña actual y un código, desactiva el doble factor. |

## Primera configuración

Para crear la primera cuenta de administración en una base de datos vacía. Solo funciona si existe la variable `SETUP_SECRET` y mientras no haya ninguna cuenta de administración activa; después responde `SETUP_DONE`. Máximo 10 intentos por IP cada hora.

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/setup` | Público | `{ available }`: si la pantalla `/configurar` del frontend se puede usar. |
| POST | `/setup/admin` | Público con `SETUP_SECRET` | Crea la cuenta (correo `@edu.gva.es` o, de forma provisional, `@alu.edu.gva.es`) y devuelve el enlace para elegir la contraseña, sin enviar correo. Repetirlo da un enlace nuevo y anula el anterior. |

## Organización del centro

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET, POST | `/courses` | A (escritura); A, P (lectura) | Lista y crea cursos. |
| PATCH | `/courses/:id` | A | Cambia nombre, tutor o archiva. |
| PUT | `/courses/:id/delegates` | T | Nombra o quita delegado y subdelegado. |
| PUT | `/courses/:id/delegates-publish` | T | Deja al delegado y al subdelegado publicar exámenes y entregas de cualquier asignatura del curso (P6). |
| DELETE | `/courses/:id/delegates-publish` | T | Quita ese permiso; lo publicado se queda. |
| GET, POST | `/subjects` | A (escritura); A, P (lectura) | Lista y crea asignaturas con sus cursos y profesores. |
| PATCH | `/subjects/:id` | A | Cambia cursos o profesorado. |
| GET | `/teachers` | A | Lista el profesorado, para elegir tutores y docentes de cada asignatura. |
| POST | `/teachers` | A | Da de alta un profesor y le envía invitación. |
| PUT | `/teachers/:id/head-of-studies` | A (solo administración) | Da el permiso de jefatura de estudios a un profesor (P9). Puede haber varios. |
| DELETE | `/teachers/:id/head-of-studies` | A (solo administración) | Quita el permiso de jefatura. Tiene efecto en la siguiente petición. |
| GET | `/admins` | A | Lista las cuentas de administración activas o invitadas. |
| POST | `/admins` | A | Invita a otra persona (`@edu.gva.es`) como administración. |
| DELETE | `/users/{id}/2fa` | A (solo administración) | Quita la verificación en dos pasos de una cuenta del personal que perdió el móvil y sus códigos. |
| DELETE | `/admins/{id}` | A | Retira una cuenta de administración, también la propia para cederla. Nunca la última activa (`LAST_ADMIN`). |
| GET | `/courses/:id/students` | A, PC, T | Lista el alumnado del curso con su estado (invitado o activo). |
| POST | `/courses/:id/students` | A, PC | Admite alumnos por correo (uno o una lista) y les asigna asignaturas. Responde con un informe por correo: invitado, matriculado, ya matriculado o rechazado. |
| PATCH | `/courses/:id/students/:studentId` | A, PC | Pone el nombre real del alumno (`name`); el provisional sale del correo. Es el de la cuenta: se ve en todos sus cursos. |
| DELETE | `/courses/:id/students/:studentId` | A, PC | Retira a un alumno del curso; pierde el acceso al instante. |
| POST | `/invitations/:id/resend` | PC, A | Reenvía o devuelve el enlace de invitación del usuario `:id`; el enlace anterior deja de valer. |
| GET, PATCH | `/settings` | A | Lee y cambia los límites; cada cambio se puede deshacer. |
| POST | `/settings/undo` | A | Deshace el último cambio de límites. |
| GET | `/stats?academicYear=` | A | Estadísticas del centro para jefatura: carga por curso de las próximas 6 semanas, entradas publicadas por semana, antelación y cambios de fecha de los exámenes, exámenes por asignatura, cuentas y avisos. Solo cifras por curso y asignatura: nunca nombres de alumnos ni datos por profesor. |

## Calendario

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/calendar?from=&to=&courseId=&subjectId=&type=` | AL, PC, D | Entradas visibles para el usuario en el rango (máximo 92 días, si no `RANGE_TOO_LARGE`), incluidas las de varios días que se solapan. El alumnado ve solo las asignaturas de su matrícula (todas si no tiene ninguna concreta). Sin `courseId`, incluye sus notas personales. Cada entrada lleva `canEdit` y `done` (si quien pregunta marcó la entrega como hecha; privado). Devuelve también `subjects` con el nombre de las asignaturas que aparecen, porque el alumnado no puede pedir la lista de asignaturas. |
| GET | `/calendar/search?q=&courseId=` | AL, PC, D | Busca por título (2 a 60 caracteres) entre las entradas que el usuario ve, en el curso académico actual. No distingue mayúsculas ni tildes, y los símbolos se buscan tal cual. Mismas reglas de visibilidad que `/calendar`; sin `courseId` incluye sus notas personales; `courseId` ajeno: 404. Como mucho 50 resultados por fecha, con `subjects` igual que `/calendar`. |
| POST | `/entries` | Según tipo (ver modelo de datos) | Crea una entrada. Si es un examen o una entrega que supera los límites (por semana, por día o elementos por día), responde 409 con `WORKLOAD_LIMIT_EXCEEDED` y el detalle; se reenvía con `confirmOverload: true` para guardarlo igualmente. Si cae en un día no lectivo responde 409 con `NON_LECTIVE_DAY`; se reenvía con `confirmNonLective: true`. Los dos avisos llevan el detalle en `error.details`: `{ overloads: [{ limit, max, count, period }] }` (`period` es la semana ISO o la fecha) y `{ date, reason: weekend \| holiday \| no_classes, name? }`. Primero se comprueba el día no lectivo: en un festivo la carga no cuenta. `link` opcional: solo `https://` (si no, 400). |
| PATCH, DELETE | `/entries/:id` | Autor; PC puede ocultar notas del grupo | Edita o borra (borrado lógico). El curso y la asignatura no cambian. El tipo (`type`) se puede corregir entre examen, entrega y evento: examen y entrega necesitan asignatura (si no, 400), y con el tipo nuevo quien edita debe poder seguir editándola (un delegado no la convierte en evento; si no, 404); las notas no cambian de tipo (400). El cambio de tipo queda en el historial. Edición simultánea: 409 `ENTRY_CHANGED`. Al mover un examen o una entrega de fecha, o al convertir algo en examen o entrega, los mismos avisos que al crearlo. Las marcas de «hecha» solo se muestran mientras sea una entrega. Con `{ hidden: true | false }` (sin otros campos), el profesorado del curso oculta o vuelve a mostrar una nota del grupo; queda en el historial. Cada entrada lleva `canEdit` y `canHide`. Errores de alta y edición: `COURSE_ARCHIVED`, `OUT_OF_ACADEMIC_YEAR`, `INVALID_SUBJECT`. Sin permiso: 404. |
| PUT | `/entries/:id/done` | Quien ve la entrega | Marca una entrega como hecha. Marca privada de quien la pone (colección `entrydones`, una por persona y entrada); no cambia la entrada ni su historial. Solo entregas (`assignment`; otros tipos: 400) que la persona puede ver (si no, 404). Repetirla no cambia nada. Devuelve la entrada con `done: true`. |
| DELETE | `/entries/:id/done` | Quien ve la entrega | Quita la marca. Idempotente. Devuelve la entrada con `done: false`. |
| GET | `/entries/:id/history` | PC | Historial de cambios, paginado, también de entradas borradas. Las notas personales no tienen historial. |
| GET | `/courses/:id/workload?from=&to=` | PC, T, AL | Exámenes y entregas por semana ISO (completa, de lunes a domingo) y por día, con las notas del grupo como contexto. Cada día indica si es lectivo y si está cargado; cada semana, si supera el límite. Los exámenes en días no lectivos no suman a la semana; las entregas sí, aunque venzan en fin de semana o festivo. Máximo 92 días. El alumnado ve solo las asignaturas de su matrícula (todas si no tiene ninguna concreta) y no cuenta las notas «solo profesorado». |

## Calendario escolar

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/school-calendar?academicYear=` | Cualquier usuario con sesión | Fechas de clase y días no lectivos. |
| PUT | `/school-calendar/:academicYear` | A | Sustituye el calendario del curso; se puede deshacer. |
| POST | `/school-calendar/:academicYear/import` | A | Recarga las fechas oficiales precargadas sin tocar las manuales. |
| POST | `/school-calendar/:academicYear/undo` | A | Deshace el último cambio del calendario escolar. |
| POST | `/school-calendar/:academicYear/days` | P, A | Añade un día o un periodo no lectivo (`source: manual`). Devuelve 201 con el calendario. Se puede deshacer. |
| DELETE | `/school-calendar/:academicYear/days/:dayId` | P, A | Quita un día no lectivo. Los días oficiales solo los quita A (si no, 403 `OFFICIAL_DAY`). Día inexistente: 404 `DAY_NOT_FOUND`. |

## iCal

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/ical/token` | Yo | `{ active }`: si tengo un enlace en uso (la URL no se puede volver a mostrar). |
| POST | `/ical/token` | Yo | Crea o regenera el enlace secreto (201 `{ url }`); el anterior deja de funcionar. Solo se guarda el hash del token. |
| DELETE | `/ical/token` | Yo | Revoca el enlace (204). |
| GET | `/ical/:token.ics` | Quien tenga el enlace | Calendario del usuario en formato iCalendar (`text/calendar`), sin sesión. Enlace no válido, revocado o de una cuenta desactivada: 404. |

El feed incluye exámenes, entregas, eventos y notas del grupo visibles para todo el curso, de 60 días atrás a 365 días adelante. Por si el enlace se filtra, **nunca** incluye notas personales, notas "solo profesorado" ni notas ocultas, aunque su dueño pueda verlas en la web. El token no aparece en los logs.

## Tareas programadas (Vercel Cron)

Solo las llama Vercel Cron con `Authorization: Bearer <CRON_SECRET>`; sin él, 401. No son para el frontend.

| Método | Ruta | Qué hace |
| --- | --- | --- |
| GET | `/cron/invitations` | Cada día reintenta los correos de invitación que fallaron: crea una invitación nueva (la anterior no se anula) para las cuentas aún pendientes. Máximo 50 por ejecución y 3 intentos por cuenta; si fallan 3 envíos seguidos, corta. No gasta el cupo diario del profesor. Devuelve `{ candidates, sent, failed, aborted }`. |
| GET | `/cron/backup` | Cada domingo guarda en un almacén Vercel Blob **privado** un JSON comprimido (`backups/calendario-AAAA-MM-DD.json.gz`) con usuarios, cursos, asignaturas, matrículas, entradas, ajustes, calendarios escolares y sus historiales. No incluye contraseñas, enlaces iCal, invitaciones ni sesiones. Conserva las 4 últimas. Devuelve `{ pathname, bytes, counts, deleted }`. |
