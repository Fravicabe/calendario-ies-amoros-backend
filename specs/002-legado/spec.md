# Especificación 002: Legado, material que pasa de un curso al siguiente

**Rama**: `002-legado`
**Creada**: 2026-12-05
**Estado**: Aprobada para implementar (2026-12-08). Las reglas se pueden ajustar cuando la revise el profesorado o la biblioteca.

Legado permite que un alumno done al centro material educativo que ya no usa (libros, calculadoras, cuadernos, material de escritura) y que otro alumno lo pida prestado o se lo quede. Es una propuesta del alumnado y las reglas pueden cambiar cuando el profesorado la revise. Se implementa después del calendario (especificación 001).

Ejemplo: un alumno termina 2º DAW y su libro de IPE II queda sin uso. Lo publica en Legado, lo entrega a su tutor y el tutor confirma que lo ha recibido. Tras el verano, un alumno que empieza 2º DAW ve el libro mientras consulta el calendario, lo pide y lo recibe en préstamo hasta final de curso.

## Dos tipos de objeto

| Tipo | Ejemplos | Qué pasa al pedirlo |
| --- | --- | --- |
| Préstamo | Libros, calculadoras, material duradero | Se presta hasta final de curso y se devuelve al centro, que lo vuelve a ofrecer. |
| Donación definitiva | Cuadernos poco usados, lápices, bolígrafos | Quien lo recibe se lo queda. No se devuelve. |

## Ciclo de vida de un objeto

```mermaid
stateDiagram-v2
    [*] --> Propuesto: el alumno lo sube
    Propuesto --> Rechazado: no aprobado
    Propuesto --> Recibido: el tutor lo recibe en mano
    Recibido --> Disponible: aprobado
    Disponible --> Pedido: un alumno lo pide
    Pedido --> Prestado: préstamo
    Pedido --> Entregado: donación definitiva
    Prestado --> Disponible: devuelto en buen estado
    Prestado --> Retirado: devuelto deteriorado
    Rechazado --> [*]
    Entregado --> [*]
    Retirado --> [*]
```

## Aclaraciones (2026-12-08)

El usuario decide implementar Legado completo ya. La biblioteca del centro hace algo parecido sin digitalizar; si más adelante quiere usarlo, basta con nombrar responsables de Legado y usar «Biblioteca» como ubicación.

- **Quién gestiona**: administración, jefatura, responsables de Legado (cuentas de profesorado que nombra la administración o la jefatura) y la tutoría de cualquier curso relacionado con el objeto. Gestionar es aprobar, rechazar, corregir, entregar, recoger y retirar.
- **Cursos relacionados**: los que, en el curso académico actual, tienen una asignatura con el mismo nombre que la del objeto (sin distinguir mayúsculas ni tildes). Así, un libro donado en 2025-2026 se ofrece en 2026-2027, aunque las asignaturas de cada año sean registros distintos.
- **Recibir y aprobar es un solo paso**: quien gestiona confirma que lo tiene en mano, indica dónde queda guardado y lo aprueba. Por eso no hay estado «Recibido» aparte. «Pedido» tampoco es un estado del objeto: las peticiones forman una cola y el objeto sigue disponible hasta que se entrega.
- **Estados del objeto**: propuesto, disponible, prestado, entregado (donación definitiva), rechazado, retirado y anulado (el alumno retira su propuesta antes de que se apruebe).
- **Fotos**: hasta 3 por objeto, JPEG, PNG o WebP de hasta 1 MB. El navegador las reduce a 1280 px antes de subirlas; el servidor comprueba el formato por su contenido y borra los metadatos (GPS, dispositivo, fecha). Se guardan en la base de datos, sin servicios externos. «Sin personas» lo declara el alumno al subirlas y lo comprueba quien aprueba.
- **Límites**: 3 préstamos activos (configurable de 0 a 20 en Límites; 0 desactiva los préstamos), 3 peticiones pendientes y 5 propuestas pendientes por alumno. Para que nadie llene la base de datos proponiendo y anulando (o pidiendo y cancelando) sin fin, además hay un tope de 10 propuestas y 15 peticiones cada 24 horas por alumno. Las donaciones definitivas no cuentan como préstamo.
- **Lista de espera**: primero quien no tiene ningún préstamo activo y, dentro de cada grupo, por orden de petición. Quien gestiona puede saltarse el orden indicando el motivo, que queda en el historial.
- **Devolución prevista**: el 30 de junio del curso académico, editable al entregar.
- **Retrasos**: con un préstamo vencido, el alumno no puede hacer peticiones nuevas.
- **Registrar un objeto entregado en persona** (decisión del usuario, 2026-12-08): quien gestiona puede dar de alta un objeto que ya tiene en la mano, sin que nadie lo proponga en la aplicación. Queda disponible al momento, con su ubicación. Como donante se elige a un alumno del curso (cuenta para su promoción y le aparece en «Mis cosas») o a nadie, si no se sabe o lo da el centro; sin donante no hay promoción y no cuenta para el ranking.
- **RF-L05 sin correo**: el aviso de devoluciones pendientes aparece dentro de la aplicación 30 días antes de la fecha de devolución, y siempre que haya un préstamo vencido.
- **Ahorro estimado (RF-L04)**: quien aprueba puede poner un valor aproximado en euros. El panel suma ese valor cada vez que el objeto se entrega a alguien.
- **Ranking (RF-L06)**: las 3 primeras promociones con al menos un objeto aprobado. Es visible para todo el mundo.

## Escenarios de usuario y pruebas

### L1. Ofrecer un objeto (alumno)

Como alumno, quiero publicar un objeto con foto, nombre, descripción, estado de conservación y la asignatura para la que sirve. Si la asignatura se imparte en varios cursos (por ejemplo IPE, en todos los grados medios y superiores), el objeto se ofrece a todos ellos.

1. El objeto queda como "pendiente de entrega" y no lo ve nadie más hasta que se apruebe.
2. Al subir la foto se eliminan sus metadatos (ubicación GPS, dispositivo). No se admiten fotos con personas.

### L2. Recibir y aprobar (tutor o responsable de Legado)

Como tutor, o responsable de Legado si el administrador lo nombra, quiero confirmar que he recibido físicamente el objeto y aprobarlo, rechazarlo o corregir su descripción.

1. Solo al aprobarlo el objeto pasa a "disponible" y lo ve el alumnado.
2. Se indica dónde queda guardado (por ejemplo, biblioteca o departamento).
3. Si el objeto se entregó en persona sin proponerlo antes, quien gestiona lo registra directamente, a nombre de un alumno del curso o sin donante.

### L3. Pedir un objeto (alumno)

Como alumno, quiero ver los objetos disponibles, filtrarlos por curso y asignatura y pedir uno explicando para qué lo necesito.

1. Si varios alumnos piden el mismo objeto, se forma una lista de espera por orden de petición, con prioridad para quien no tiene ningún préstamo activo.
2. Un alumno tiene como máximo 3 préstamos activos a la vez. El administrador puede cambiar este límite. Las donaciones definitivas no cuentan.

### L4. Entregar y recuperar (profesor)

Como profesor, quiero registrar a quién entrego cada objeto, la fecha de devolución y su estado al volver.

1. Si un préstamo no se devuelve a tiempo, el alumno no puede hacer nuevas peticiones hasta que se resuelva.
2. Un objeto deteriorado puede retirarse del catálogo.

### L5. Descubrir el legado desde el calendario (alumno)

Como alumno de 2º DAW, quiero ver en el calendario un aviso discreto como "Hay 2 libros de IPE II disponibles", para no tener que buscarlo.

## Requisitos funcionales

- **RF-L01** Todo cambio de estado queda registrado con usuario y fecha: quién donó, quién aprobó, quién recibió y cuándo se devolvió.
- **RF-L02** Ningún nombre de alumno es público: solo profesorado y administración ven quién donó y quién tiene cada objeto. Al alumnado se le muestra la promoción donante, por ejemplo "Donado por 2º DAW, promoción 2025-2026".
- **RF-L03** El profesorado ve el historial completo de cada alumno: objetos donados, pedidos y devoluciones pendientes.
- **RF-L04** Panel para el centro con cifras: objetos reutilizados, préstamos activos y ahorro estimado para las familias. Sirve también como evidencia para el plan de digitalización.
- **RF-L05** Al final de curso, el sistema recuerda a cada alumno las devoluciones pendientes.
- **RF-L06** Ranking de promociones que más han donado. Solo muestra las primeras posiciones, nunca las últimas ni las promociones que no han donado, para no señalar a nadie.

## Entidades

- **Objeto**: nombre, descripción, fotos, tipo, estado de conservación, asignatura y cursos relacionados, ubicación, estado, promoción donante.
- **Petición**: alumno, objeto, motivo, fecha, posición en la lista de espera.
- **Préstamo**: objeto, alumno, profesor que entrega, fechas de entrega, devolución prevista y devolución real, estado al volver.

## Fuera de alcance

Compraventa entre alumnos, mensajería entre donante y receptor y material que no sea educativo.
