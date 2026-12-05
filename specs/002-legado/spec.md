# Especificación 002: Legado, material que pasa de un curso al siguiente

**Rama**: `002-legado`
**Creada**: 2026-12-05
**Estado**: Borrador, pendiente de validar con el profesorado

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

## Escenarios de usuario y pruebas

### L1. Ofrecer un objeto (alumno)

Como alumno, quiero publicar un objeto con foto, nombre, descripción, estado de conservación y la asignatura para la que sirve. Si la asignatura se imparte en varios cursos (por ejemplo IPE, en todos los grados medios y superiores), el objeto se ofrece a todos ellos.

1. El objeto queda como "pendiente de entrega" y no lo ve nadie más hasta que se apruebe.
2. Al subir la foto se eliminan sus metadatos (ubicación GPS, dispositivo). No se admiten fotos con personas.

### L2. Recibir y aprobar (tutor o responsable de Legado)

Como tutor, o responsable de Legado si el administrador lo nombra, quiero confirmar que he recibido físicamente el objeto y aprobarlo, rechazarlo o corregir su descripción.

1. Solo al aprobarlo el objeto pasa a "disponible" y lo ve el alumnado.
2. Se indica dónde queda guardado (por ejemplo, biblioteca o departamento).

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
