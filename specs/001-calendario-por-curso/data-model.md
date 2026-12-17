# Modelo de datos: especificación 001

Colecciones de MongoDB. Todas incluyen `createdAt` y `updatedAt`. Los identificadores son `ObjectId`.

```mermaid
erDiagram
    USER ||--o{ ENROLLMENT : "se matricula"
    COURSE ||--o{ ENROLLMENT : tiene
    COURSE }o--o{ SUBJECT : "se imparte en"
    USER }o--o{ SUBJECT : imparte
    COURSE ||--o| USER : tutor
    COURSE ||--o{ USER : "delegado y subdelegado"
    COURSE ||--o{ ENTRY : contiene
    USER ||--o{ ENTRY : crea
    ENTRY ||--o{ ENTRY_HISTORY : "cambios"
```

## users

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `email` | string | Único, en minúsculas. Alumnos: termina en `@alu.edu.gva.es`. Profesores: `@edu.gva.es`. |
| `name` | string | 1 a 100 caracteres. |
| `role` | enum | `admin`, `teacher`, `student`. Tutor, delegado y responsable de Legado no son roles: se derivan de los cursos. |
| `status` | enum | `invited`, `active`, `disabled`. |
| `passwordHash` | string | Argon2id. Ausente mientras está invitado. Nunca se devuelve por la API. |
| `locale` | enum | `es`, `ca-valencia`, `en`. Por defecto `es`. |
| `icalTokenHash` | string | Opcional. |
| `headOfStudies` | `{grantedBy, grantedAt}` | Opcional, solo profesorado: permiso de jefatura de estudios (P9), con quién y cuándo se concedió. |

Índices: `email` único.

## courses

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `name` | string | Por ejemplo "1º DAW". |
| `cycle` | string | Por ejemplo "DAW", "SMR". |
| `level` | enum | `medio`, `superior`. Sirve para ofrecer objetos de Legado a todos los grados de un nivel. |
| `academicYear` | string | Formato `2026-2027`. |
| `tutorId` | ObjectId | Profesor. Opcional. |
| `delegateId`, `subdelegateId` | ObjectId | Alumnos matriculados en el curso. Opcionales. |
| `delegatesPublish` | `{grantedBy, grantedAt}` o `null` | El tutor deja al delegado y al subdelegado publicar exámenes y entregas de cualquier asignatura del curso (P6). Sin el campo o `null`: no pueden. Sustituye al antiguo `delegateSubjects` (permiso por asignatura, 2026-12-15), que se ignora. |
| `archived` | boolean | `true` al cerrar el año académico. |

Índices: `{ name, academicYear }` único.

## subjects

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `name` | string | Por ejemplo "Bases de Datos", "IPE II". |
| `courseIds` | ObjectId[] | Una asignatura común como IPE puede estar en muchos cursos. |
| `teacherIds` | ObjectId[] | Profesorado que la imparte. |
| `academicYear` | string | |

Índices: `courseIds`, `teacherIds`.

## enrollments

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `studentId` | ObjectId | |
| `courseId` | ObjectId | |
| `subjectIds` | ObjectId[] | Asignaturas que cursa en ese curso. |

Índices: `{ studentId, courseId }` único; `courseId`.

## entries

Exámenes, entregas, eventos y notas comparten colección para pintar el calendario con una sola consulta.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `type` | enum | `exam`, `assignment`, `event`, `personal_note`, `group_note`. |
| `title` | string | 1 a 120 caracteres. |
| `description` | string | Hasta 2.000 caracteres, texto plano. |
| `date`, `endDate` | string | `YYYY-MM-DD`. `endDate` igual o posterior a `date`; se guarda siempre (igual a `date` si es un solo día) para buscar por rango sin casos especiales. Dura como mucho 92 días (`ENTRY_TOO_LONG`). Con curso, dentro de su año académico; las notas personales, del 1 de septiembre del curso anterior al 31 de agosto del siguiente (`OUT_OF_RANGE`). |
| `time` | string | `HH:mm`, opcional. |
| `link` | string | Enlace a Aules, Moodle o un documento, opcional. Solo `https://`, sin usuario ni contraseña, sin espacios y como mucho 500 caracteres. Se guarda en el historial y sale en el iCal como `URL`. |
| `courseId` | ObjectId | Obligatorio salvo en notas personales. |
| `subjectId` | ObjectId | Obligatorio en exámenes y entregas. |
| `authorId` | ObjectId | |
| `visibility` | enum | `course` (curso y profesorado), `teachers` (solo profesorado del curso), `private` (solo el autor). |
| `hidden` | boolean | Un profesor del curso puede ocultar una nota del grupo inadecuada. |
| `deletedAt` | date | Borrado lógico, para conservar el historial. |

Reglas que valida el servicio:
- Un día está "cargado" cuando suma `maxExamsPerDay` exámenes o `maxItemsPerDay` elementos entre exámenes y entregas.
- `exam` y `assignment`: solo los crea un profesor que imparte `subjectId` en `courseId`; visibilidad `course`.
- `event`: lo crea un profesor del curso; visibilidad `course`.
- `personal_note`: la crea cualquier usuario para sí mismo; visibilidad `private`; sin `courseId`.
- `group_note`: solo el delegado o subdelegado del curso; visibilidad `course` o `teachers`.

Índices: `{ courseId, date }`, `{ authorId, type, date }`.

## entry_history

Registro de cada alta, cambio y borrado de exámenes, entregas, eventos y notas del grupo: `entryId`, `actorId`, `action` (`create`, `update`, `delete`, `hide`, `unhide`), `changes` (`{ field, from, to }` de título, descripción, fechas, hora y visibilidad; `null` si no tenía valor), `at`. Las notas personales no se registran aquí para no guardar su contenido más veces de las necesarias.

## settings

Documento único con los límites que cambia el administrador: `maxExamsPerWeek` (3), `maxExamsPerDay` (2), `maxItemsPerDay` (3, exámenes y entregas juntos), `maxActiveLoans` (3, para la especificación 002). Cada cambio guarda quién y cuándo, para poder deshacerlo (P7).

## school_calendars

Uno por curso académico.

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `academicYear` | string | `2026-2027`. Único. |
| `startDate`, `endDate` | string | Primer y último día lectivo, `YYYY-MM-DD`. |
| `nonLectiveDays` | objeto[] | `{ _id, from, to, name: {es, ca, en}, scope, source, createdBy }`. Cada día tiene `_id` para poder quitarlo suelto; `createdBy` es quien añadió un día manual. `to` es igual a `from` si es un solo día. `scope`: `national`, `regional`, `local`, `school`. `source`: `official` (precargado) o `manual`. `reference`: enlace a la fuente (opcional). |

Cada cambio guarda una copia del estado anterior en `school_calendar_history` para poder deshacerlo. Las fechas oficiales precargadas viven en `src/modules/school-calendar/official/` (un archivo por curso académico, con la fuente de cada fecha).

Los exámenes en días no lectivos y fines de semana se excluyen al agregar la vista de carga; las entregas que vencen esos días sí suman a su semana (el trabajo se hace igual). Un examen en uno de ellos devuelve el aviso `NON_LECTIVE_DAY` (las entregas y los eventos no avisan) (409, confirmable con `confirmNonLective: true`).

## sessions, invitations, rate_limits

| Colección | Campos clave | Caducidad |
| --- | --- | --- |
| `sessions` | `tokenHash`, `userId`, `csrfToken`, `expiresAt`, `lastSeenAt` | Índice TTL en `expiresAt`. |
| `invitations` | `tokenHash`, `userId`, `expiresAt`, `usedAt`, `sentAt` | 7 días; índice TTL a los 30 días. |
| `rate_limits` | `key`, `count`, `resetAt` | Índice TTL en `resetAt`. |

## Vista de carga

No se guarda: se calcula con una agregación sobre `entries` filtrando `courseId`, `type` en `exam` y `assignment`, sin borrar, y agrupando por semana ISO de `date`. Con 30 cursos y un año académico son unos pocos miles de documentos, bien dentro de los límites del clúster gratuito.
