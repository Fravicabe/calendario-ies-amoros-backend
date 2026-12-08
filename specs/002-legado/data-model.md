# Modelo de datos: Legado

Todas las colecciones usan `ObjectId` y `timestamps`. Los textos se recortan y tienen longitud máxima.

## LegacyItem (`legacyitems`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `name` | string 1-100 | |
| `description` | string 0-1000 | |
| `kind` | `loan` \| `gift` | Préstamo o donación definitiva. |
| `condition` | `new` \| `good` \| `used` \| `worn` | Estado de conservación. |
| `subjectName` | string | Nombre de la asignatura al proponerlo. |
| `subjectKey` | string | Nombre normalizado, para encontrar los cursos relacionados de cada año. Índice. |
| `donorId` | ObjectId → User? | Opcional: sin donante si quien gestiona lo registró así. Nunca sale hacia el alumnado (salvo el propio donante). |
| `promotion` | `{ courseName, academicYear }?` | Promoción donante. No existe si se registró sin donante (no cuenta para el ranking). |
| `status` | `proposed` \| `available` \| `lent` \| `given` \| `rejected` \| `retired` \| `withdrawn` | Índice con `subjectKey`. |
| `location` | string 0-100 | Obligatoria al aprobar. |
| `estimatedValueCents` | entero ≥ 0, opcional | Para el ahorro estimado. |
| `photoIds` | ObjectId[] (máx. 3) | |
| `noPeopleDeclared` | boolean | El alumno declara que en las fotos no salen personas. |
| `history` | `{ at, by, action, note? }[]` | `action`: `proposed`, `registered`, `edited`, `approved`, `rejected`, `withdrawn`, `lent`, `given`, `returned`, `retired`. |

Transiciones permitidas:

| Desde | Hacia | Quién |
| --- | --- | --- |
| `proposed` | `available` | gestión (con `location`) |
| `proposed` | `rejected` | gestión (con motivo) |
| `proposed` | `withdrawn` | el donante |
| `available` | `lent` / `given` | gestión, según `kind`, al entregar |
| `lent` | `available` / `retired` | gestión, al recoger (bien / deteriorado) |
| `available` | `retired` | gestión (con motivo) |

## LegacyPhoto (`legacyphotos`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `itemId` | ObjectId → LegacyItem | Índice. |
| `mime` | `image/jpeg` \| `image/png` \| `image/webp` | Detectado por el contenido. |
| `data` | Buffer ≤ 1 MB | Sin metadatos. `select: false`. |
| `size` | entero | |
| `uploadedBy` | ObjectId → User | |

## LegacyRequest (`legacyrequests`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `itemId` | ObjectId | |
| `studentId` | ObjectId | |
| `reason` | string 1-300 | Para qué lo necesita. |
| `status` | `pending` \| `fulfilled` \| `cancelled` \| `closed` | `closed`: el objeto dejó de estar disponible. |
| `resolvedAt`, `resolvedBy` | | |

Índice único parcial `{ itemId, studentId }` con `status: 'pending'`: una sola petición pendiente por alumno y objeto.

## LegacyLoan (`legacyloans`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `itemId`, `studentId` | ObjectId | |
| `kind` | `loan` \| `gift` | Una donación definitiva también deja registro de quién la recibió. |
| `handedBy`, `handedAt` | | Quién entrega y cuándo. |
| `dueAt` | fecha, solo préstamos | Por defecto, 30 de junio del curso académico. |
| `returnedAt`, `receivedBy`, `returnCondition` (`ok` \| `damaged`), `note` | | Al recoger. |
| `skipReason` | string, opcional | Si se entregó saltándose la cola. |

Índices: `{ studentId, returnedAt }` para préstamos activos y vencidos; `{ itemId, returnedAt }`.

## Cambios en colecciones existentes

- **User**: `legacyManager?: { since, by }`, solo en cuentas de profesorado.
- **Settings**: `maxActiveLoans` (por defecto 3, de 0 a 20; ya existe en el modelo).
