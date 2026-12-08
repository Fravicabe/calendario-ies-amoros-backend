# Contrato de la API: especificación 002 (Legado)

Mismas convenciones que la [especificación 001](../../001-calendario-por-curso/contracts/api.md): rutas bajo `/api/v1`, `X-CSRF-Token` en lo que modifica datos y errores `{ error: { code, message } }`. El contrato máquina es `openapi.json`.

Leyenda: **AL** alumno, **G** gestión de Legado (administración, jefatura, responsables de Legado y la tutoría de un curso relacionado con el objeto), **P** profesorado (cualquier cuenta que no sea de alumno), **Donante** el alumno que propuso el objeto, **Todos** cualquier sesión.

## Objetos

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/legacy/items` | Todos | Catálogo. Filtros `status`, `courseId`, `subject`, `q`, `mine`. El alumnado solo ve los disponibles y los suyos, sin nombres; P ve todo con nombres. |
| POST | `/legacy/items` | AL | Propone un objeto (`name`, `description`, `kind`, `condition`, `subjectId` de uno de sus cursos, `courseId`, `noPeopleDeclared: true`). Queda `proposed`. Máximo 5 propuestas pendientes y 10 cada 24 horas (`429 DAILY_PROPOSAL_LIMIT`). |
| POST | `/legacy/items/register` | G | Registra un objeto entregado en persona: los campos de proponer más `location`, `estimatedValueCents?` y `donorId` (alumno del curso o `null`). Queda `available`. Sin donante, `promotion` es `null` y no cuenta para el ranking. Errores `INVALID_SUBJECT`, `INVALID_DONOR`. |
| GET | `/legacy/register/courses` | G | Cursos activos (con sus asignaturas) en los que puedo registrar: todos para A, J y responsables; la tutoría, los suyos. |
| GET | `/legacy/register/courses/{id}/students` | G del curso | Alumnado del curso (`id`, `name`), para elegir donante. |
| GET | `/legacy/items/{id}` | Todos* | Detalle. *Un objeto no aprobado solo lo ven su donante y P. |
| PATCH | `/legacy/items/{id}` | G, Donante | Corrige datos. El donante solo mientras está `proposed`; `location` y `estimatedValueCents` solo G. |
| PUT | `/legacy/items/{id}/photos` | G, Donante | Sube una foto (cuerpo binario JPEG, PNG o WebP, máx. 1 MB). Se borran sus metadatos. Máximo 3. |
| DELETE | `/legacy/items/{id}/photos/{photoId}` | G, Donante | Quita una foto. |
| GET | `/legacy/photos/{photoId}` | Como el objeto | La imagen, con `nosniff` y CSP `default-src 'none'`. |
| POST | `/legacy/items/{id}/approve` | G | Confirma que lo tiene en mano y lo aprueba (`location`, `estimatedValueCents?`). |
| POST | `/legacy/items/{id}/reject` | G | Lo rechaza con un motivo. |
| POST | `/legacy/items/{id}/withdraw` | Donante | Anula su propuesta mientras esté `proposed`. |
| POST | `/legacy/items/{id}/retire` | G | Lo retira del catálogo con un motivo (solo si está `available`). |

## Peticiones, entregas y devoluciones

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| POST | `/legacy/items/{id}/requests` | AL | Pide el objeto con un motivo. Falla con `LOAN_LIMIT`, `REQUEST_LIMIT`, `OVERDUE_LOAN`, `ALREADY_REQUESTED` o `429 DAILY_REQUEST_LIMIT` (15 cada 24 horas). |
| DELETE | `/legacy/requests/{id}` | Quien pidió | Cancela su petición pendiente. |
| GET | `/legacy/items/{id}/requests` | G | Cola de espera en orden (primero quien no tiene préstamos activos). |
| POST | `/legacy/items/{id}/handover` | G | Entrega a una petición (`requestId`, `dueDate?` en formato `AAAA-MM-DD`, por defecto el 30 de junio del curso; `skipReason` si no es la primera de la cola). Préstamo o donación definitiva según el tipo. Cierra las demás peticiones si es definitiva. |
| POST | `/legacy/loans/{id}/return` | G | Recoge un préstamo (`condition: ok \| damaged`, `note?`). Bien: vuelve a `available`. Deteriorado: `retired`. |
| GET | `/legacy/loans` | G | Préstamos activos o vencidos (`status=active \| overdue`). |
| GET | `/legacy/me` | AL | Mis propuestas, peticiones (con posición en la cola), préstamos, contadores y límites (`activeLoans`, `maxActiveLoans`, `pendingRequests`, `maxPendingRequests`), `overdue` (no puedo pedir) y `remindReturns` (aviso de devolución: faltan 30 días o menos, o hay algo vencido; RF-L05). |
| GET | `/legacy/students/{id}/history` | P | Historial de un alumno: donados, pedidos, préstamos y devoluciones pendientes (RF-L03). |

## Calendario, panel y ranking

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/legacy/summary?courseId=` | Quien ve el calendario de ese curso | Objetos disponibles por asignatura para un curso (L5): `{ items: [{ subjectName, count }] }`. |
| GET | `/legacy/stats` | G | Cifras agregadas, sin nombres (RF-L04): `donated`, `available`, `pendingApproval`, `handedOver`, `activeLoans`, `overdueLoans` y `savingsCents` (valor estimado de cada entrega). |
| GET | `/legacy/ranking` | Todos | Las 3 primeras promociones por objetos aprobados (disponibles, prestados, entregados o retirados): `{ items: [{ position, courseName, academicYear, donated }] }`. Nunca lista promociones sin donaciones (RF-L06). |

## Cuentas y ajustes

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| PUT | `/teachers/{id}/legacy-manager` | Administración, jefatura | Nombra responsable de Legado. |
| DELETE | `/teachers/{id}/legacy-manager` | Administración, jefatura | Quita el nombramiento. |
| PATCH | `/settings` | Administración, jefatura | Admite `maxActiveLoans` (0-20, ya existe). |
