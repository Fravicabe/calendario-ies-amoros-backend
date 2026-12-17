# Especificación 001: calendario compartido por curso

**Rama**: `001-calendario-por-curso`
**Creada**: 2026-12-05
**Estado**: Aprobada para planificar

La aplicación permite que alumnado y profesorado de un curso vean en un mismo calendario las entregas, exámenes y eventos, y que el profesorado detecte las semanas sobrecargadas antes de poner una fecha.

## Roles

| Rol | Qué puede hacer |
| --- | --- |
| Administración | Cuenta técnica de respaldo, casi sin uso diario. Tiene todo el panel por si falta jefatura y es la única que da o quita el permiso de jefatura y gestiona las cuentas de administración. |
| Jefatura de estudios (profesor) | Profesor con el permiso de jefatura; puede haber uno o varios y cambia cuando cambia el puesto. Además de dar sus clases, usa el panel (cursos, asignaturas, profesorado, alumnado, calendario escolar, límites y estadísticas), ve el calendario, la carga y el historial de todos los cursos y publica y corrige entradas en cualquiera de ellos. |
| Profesor | Admite alumnos por su correo del centro, los asigna a cursos y asignaturas, crea y edita entradas de sus asignaturas y ve la carga de sus cursos. |
| Tutor (profesor) | Profesor con un curso asignado como tutoría (por ejemplo, el tutor de 1º DAW, que además imparte Bases de Datos allí y otras asignaturas en otros cursos). Nombra delegado y subdelegado y recibe y aprueba objetos de Legado. |
| Alumno | Ve el calendario de sus cursos y añade notas personales que solo ve él. |
| Delegado y subdelegado (alumnos) | Lo mismo que un alumno, más publicar notas del grupo visibles para todo el curso o solo para el profesorado. Si el tutor se lo permite, también publican exámenes y entregas de cualquier asignatura del curso (P6). Los nombra el tutor; un curso puede no tenerlos. |

## Escenarios de usuario y pruebas

### P1. Consultar el calendario del curso (alumno)

Como alumno de 1º DAW, quiero ver en un calendario mensual y semanal todas las entregas, exámenes y eventos de mi curso, para organizarme.

1. **Dado** un alumno de 1º DAW, **cuando** abre el calendario, **entonces** solo ve entradas de 1º DAW y de sus asignaturas.
2. Puede filtrar por asignatura y por tipo (entrega, examen, evento).
3. Cada tipo tiene un color e icono propios, distinguibles también sin color.
4. Puede buscar por título en el curso académico actual (pedido del usuario, 2026-12-06), sin distinguir mayúsculas ni tildes. Solo encuentra lo que ya ve en su calendario.
5. Puede marcar una entrega como hecha (pedido del usuario, 2026-12-07). La marca es privada: solo la ve quien la pone; no cuenta para la carga, no sale en estadísticas ni en el iCal y no queda en el historial de la entrada.

### P2. Publicar una fecha (profesor)

Como profesor de Programación en 1º DAW, quiero crear un examen o una entrega con fecha, hora, título y descripción, para que mis alumnos lo vean al momento.

1. Solo puede crear entradas en asignaturas que imparte.
2. Puede editar y borrar sus propias entradas. Los cambios quedan registrados (quién y cuándo).
3. Puede añadir un enlace a Aules, Moodle o un documento (pedido del usuario, 2026-12-06). Solo se admiten enlaces `https://`, que se abren en otra pestaña.

### P3. Ver la carga de un curso (profesor)

Como profesor, antes de fijar un examen quiero ver cuántos exámenes y entregas tiene ya ese curso cada día y cada semana, para no saturar al grupo.

1. Existe una vista de carga por curso que muestra, por semana, el número de exámenes y entregas, con una escala de colores.
2. Si al crear un examen el curso pasa de 3 exámenes en una semana, de 2 exámenes en un mismo día o de 3 elementos en un mismo día (exámenes y entregas juntos), el sistema avisa antes de guardar. Por ejemplo, un día con 2 exámenes y 1 entrega ya está en el límite, y un cuarto elemento avisa. El administrador cambia estos límites desde su panel. El aviso no impide guardar.
3. Un día que llega a 2 exámenes, o a 3 elementos entre exámenes y entregas, se marca como "Día cargado" en el calendario y en la vista de carga.
4. Los días no lectivos (P8) no cuentan como días de clase al calcular la carga.
5. **El alumnado también ve la carga** (pedido del usuario, 2026-12-06), para saber de un vistazo qué semanas vienen más cargadas. Ve solo cifras de sus asignaturas y nunca las notas «solo profesorado».

### P4. Admitir alumnos (profesor)

Como profesor, quiero dar de alta alumnos escribiendo su correo `@alu.edu.gva.es` (uno a uno o pegando una lista) y asignarlos a un curso y unas asignaturas.

1. Se rechaza cualquier correo de otro dominio.
2. El alumno recibe una invitación por correo y activa su cuenta eligiendo su contraseña. Hasta entonces no puede entrar. Como mejora futura, se estudiará "Entrar con Microsoft" con la cuenta GVA.
3. Un profesor puede retirar a un alumno de un curso; el alumno deja de ver ese calendario al instante.

### P5. Notas personales (alumno)

Como alumno, quiero apuntar en mi calendario cosas que solo me afectan a mí, como un viaje de 3 días o una semana en la que sé que rendiré menos, para planificarme.

1. Una nota personal solo la ve su autor. Ni los compañeros ni el profesorado ni el administrador la ven desde la aplicación.
2. Puede ocupar un día o un rango de días, y el alumno la edita o borra cuando quiera.
3. Las notas personales no cuentan en la vista de carga del curso.

### P6. Notas del grupo (delegado)

Como delegado de 1º DAW, quiero publicar notas en nombre del grupo, para que el profesorado tenga en cuenta situaciones que el grupo le ha comunicado.

1. El tutor del curso nombra un delegado y un subdelegado, o ninguno, y puede cambiarlos en cualquier momento.
2. Al crear la nota, el delegado elige su visibilidad: todo el curso y el profesorado, o solo el profesorado del curso.
3. Ejemplo: un alumno avisa al delegado de que no podrá asistir la segunda semana de noviembre; el delegado lo anota como "solo profesorado" y los profesores del curso lo ven en su calendario.
4. Por defecto, el delegado no puede crear exámenes ni entregas. Un profesor del curso puede ocultar una nota inadecuada.
6. **Permiso para publicar** (pedido del usuario, 2026-12-06; cambiado el 2026-12-15): el tutor del curso puede dejar al delegado y al subdelegado publicar exámenes y entregas de cualquier asignatura del curso, para que el grupo lleve el calendario al día. Es un único permiso del curso, sin asignaturas que elegir, que se quita en cualquier momento (antes era por asignatura y lo daba quien la impartía). Con él publican igual que el profesor, con los mismos avisos de carga y de días sin clase, pero nunca eventos. Quien imparte la asignatura y la jefatura corrigen o borran lo publicado, y el historial guarda quién hizo cada cambio. Si se quita el permiso o cambia el delegado, lo publicado se queda, pero el alumno ya no puede cambiarlo.
5. Las notas del grupo aparecen como contexto en la vista de carga, sin sumar al recuento de exámenes y entregas.

### P7. Panel de administración sencillo (jefatura de estudios)

Como jefe de estudios, aunque no maneje mucho la tecnología, quiero configurar cursos, tutores y límites sin ayuda.

1. Lenguaje llano, sin términos técnicos. Cada ajuste explica en una frase qué cambia.
2. Botones grandes, pocas opciones por pantalla y pasos guiados para las tareas largas, como dar de alta un curso.
3. Toda acción importante pide confirmación y se puede deshacer.
4. Ajustes disponibles: límite de exámenes por semana (3 por defecto), exámenes por día (2), exámenes y entregas juntos por día (3), y préstamos activos de Legado por alumno (3).
5. En el mismo panel, una pantalla "Calendario escolar" donde se revisan y corrigen las fechas de P8.
6. La portada del panel es un resumen con estadísticas para analizar el curso (pedido del usuario, 2026-12-06): exámenes y entregas próximos, carga por curso y semana frente a los límites, antelación con la que se avisan los exámenes y cuántos cambian de fecha, exámenes por asignatura, cuentas activas y avisos (semanas por encima del límite, exámenes en días sin clase, invitaciones sin aceptar, cursos sin tutoría). Solo cifras por curso y asignatura: nunca nombres de alumnos ni datos por profesor (decisión del usuario). Se puede descargar en CSV.

### P8. Calendario escolar y festivos (todos los roles; editan profesorado y administración)

Como alumno o profesor de Villena, quiero ver en el calendario los festivos y las vacaciones escolares, para no planificar nada en días sin clase.

1. El calendario muestra de forma distinta los días no lectivos: festivos nacionales y autonómicos, festivos locales de Villena, vacaciones de Navidad y de Pascua, y los días de libre disposición del municipio o del centro. Cada uno lleva su nombre escrito, no solo un color.
2. Cada curso académico trae precargadas las fechas oficiales de la Comunitat Valenciana y de Villena. La administración las revisa y puede añadir, cambiar o quitar días, por ejemplo los días de libre disposición que decida el centro. El profesorado también puede añadir días no lectivos y quitar los que se añadieron a mano; los días oficiales solo los quita la administración, para que nadie borre unas vacaciones por error.
3. Si un profesor crea un examen en un día no lectivo, el sistema avisa antes de guardar. El aviso no impide guardar. Las entregas y los eventos no avisan: entregar en fin de semana o en festivo es normal y a mucho alumnado le viene mejor.
4. Los fines de semana y los días no lectivos no cuentan como días de clase al calcular la carga (P3): un examen en ellos no suma, pero una entrega que vence ese día sí suma a su semana, porque el alumnado la prepara igual. Las semanas se muestran del lunes al viernes, con los días no lectivos marcados.
5. Un día no lectivo puede tener eventos, pero no suma al recuento de carga.

### P9. Jefatura de estudios como permiso de un profesor

Como jefe de estudios, que además doy clase, quiero ver y ordenar el calendario de todo el centro con mi cuenta de profesor, y que el puesto pase a otra persona sin crear cuentas nuevas. La administración queda como cuenta de respaldo (decisión del usuario, 2026-12-06).

1. La administración marca o desmarca a un profesor activo como jefatura. Puede haber uno o varios a la vez. Queda registrado quién lo hizo y cuándo. Al desmarcarlo, pierde el permiso en su siguiente petición.
2. Jefatura usa el panel igual que la administración, salvo la gestión de cuentas de administración y del propio permiso de jefatura: así, una contraseña de jefatura robada no permite crear administradores.
3. Jefatura ve el calendario de todos los cursos, con filtros por curso, asignatura y tipo (por ejemplo, los exámenes y entregas de Bases de Datos en 1º DAW). Ve también las notas «solo profesorado» y las ocultas, la carga y el historial de cualquier curso.
4. Jefatura publica exámenes, entregas y eventos en cualquier curso y asignatura, con los mismos avisos de carga y de días sin clase.
5. Jefatura puede corregir o borrar entradas de otro profesor (por ejemplo, si está de baja); el historial muestra quién hizo cada cambio. (Decisión del usuario, 2026-12-06.)
6. Nadie, ni jefatura ni administración, ve las notas personales del alumnado.

## Requisitos funcionales

- **RF-01** Inicio de sesión obligatorio para todo. No hay contenido público.
- **RF-02** Cada entrada tiene: tipo, título, descripción opcional, curso, asignatura (opcional en eventos), fecha, hora opcional, autor.
- **RF-03** Vistas de mes, semana y lista de próximas fechas.
- **RF-04** Un usuario puede pertenecer a varios cursos (un profesor imparte en varios; un alumno puede tener asignaturas pendientes de otro curso). Asignaturas como IPE se imparten en muchos cursos.
- **RF-05** La vista de carga agrega exámenes y entregas por curso y semana; los profesores ven la de cualquier curso en el que imparten.
- **RF-06** Exportar el calendario personal en formato iCal para añadirlo a Google Calendar u Outlook.
- **RF-08** Calendario escolar por curso académico: inicio y fin de curso, vacaciones, festivos y días de libre disposición, con ámbito (nacional, autonómico, local, centro) y nombre en los tres idiomas.
- **RF-09** El permiso de jefatura es un atributo de una cuenta de profesor, no un rol aparte: el profesor conserva sus asignaturas y tutorías. Solo la administración lo concede o retira.
- **RF-07** Interfaz en castellano, valenciano e inglés, con selector de idioma. Ningún texto va escrito directamente en el código, para poder añadir idiomas sin tocarlo.

## Entidades

- **Usuario**: nombre, correo, rol, estado (invitado, activo, desactivado) y, en el profesorado, si tiene el permiso de jefatura (con quién y cuándo se concedió).
- **Curso**: nombre (1º DAW, 2º SMR…), ciclo, año académico, tutor.
- **Asignatura**: nombre, cursos, profesores.
- **Matrícula**: qué alumno está en qué curso y asignaturas.
- **Calendario escolar**: curso académico, inicio y fin de las clases y lista de días no lectivos (fecha o rango, nombre, ámbito).
- **Entrada**: tipo, título, fechas, curso, asignatura, autor, visibilidad (curso, solo profesorado o personal), historial de cambios.

## Criterios de éxito

- Un alumno encuentra su próximo examen en menos de 10 segundos desde que inicia sesión.
- Un profesor da de alta un grupo de 30 alumnos pegando una lista en menos de 2 minutos.
- Ningún usuario puede ver ni modificar datos de un curso al que no pertenece (verificado por tests automáticos).
- La aplicación carga en menos de 2 segundos en un móvil con 4G.

## Suposiciones

- Los profesores usan correos `@edu.gva.es` y sus cuentas las crea un administrador; no se registran solos.
- El código, los nombres de variables y los commits van en inglés; la documentación y la interfaz, en los idiomas de RF-07.
- Hay un único centro (IES Hermanos Amorós).
- Los festivos oficiales se precargan desde la resolución anual de la Conselleria de Educación y desde el calendario de fiestas locales de Villena, que se publica en el diario oficial; los días de libre disposición los decide el municipio o el centro, y la administración los introduce. Antes de cada curso se comprueban las fechas con la fuente oficial.
- Los cursos se renuevan cada año académico y los datos del año anterior se archivan, no se borran.

## Fuera de alcance

Notas y calificaciones, mensajería entre usuarios, notificaciones push y app nativa.
