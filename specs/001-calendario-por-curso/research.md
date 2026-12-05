# Investigación y decisiones técnicas: especificación 001

Fecha de la investigación: 2026-12-05. Cada decisión indica lo elegido, por qué y qué se descartó.

## 1. Alojamiento del backend

**Decisión**: Vercel Hobby, con Express desplegado como una sola función.
**Por qué**: Vercel admite Express sin configuración: basta con exportar la app desde `src/app.ts`, y cada PR obtiene un despliegue de prueba ([documentación](https://vercel.com/docs/frameworks/backend/express)). El plan gratuito incluye 1.000.000 de invocaciones, 4 horas de CPU activa y 100 GB de transferencia al mes ([plan Hobby](https://vercel.com/docs/plans/hobby)), muy por encima de lo que usará un centro.
**Limitaciones a tener en cuenta**: `express.static()` no funciona (no lo necesitamos); los errores no capturados deben gestionarse bien; el estado en memoria no se comparte entre instancias.
**Descartado**: Render gratuito (el servicio se duerme cuando no hay tráfico y el primer acceso es lento); otros proveedores sin plan gratuito permanente. Estos datos no se han vuelto a verificar hoy.

## 2. Base de datos

**Decisión**: MongoDB Atlas, clúster gratuito.
**Límites** ([documentación](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)): 0,5 GB de datos, 500 conexiones, 100 operaciones por segundo, 10 GB de transferencia semanal y pausa automática tras 30 días sin conexiones. Sin copias de seguridad automáticas.
**Consecuencias**: un trabajo programado exporta los datos semanalmente (fase 7); la conexión de Mongoose se reutiliza entre invocaciones para no agotar conexiones.

## 3. Mismo dominio para web y API

**Decisión**: el frontend declara en `vercel.json` un rewrite de `/api/:path*` hacia el dominio del backend.
**Por qué**: Firefox y Safari bloquean por defecto las cookies de terceros ([MDN](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/third-party_cookies)). Si web y API estuvieran en dominios distintos, la sesión no funcionaría en iPhone. Con el rewrite la cookie es de primera parte y no hace falta CORS.

## 4. Framework y validación

**Decisión**: Express 5.3 (versión `latest` en npm), Zod 4 para validar entradas y generar el contrato OpenAPI con `@asteasolutions/zod-to-openapi`.
**Por qué**: Express es el framework que se enseña en DAW, lo que facilita mantenerlo; Express 5 gestiona de serie los errores de funciones `async`. Un solo esquema Zod sirve para validar, tipar y documentar.
**Descartado**: Fastify (mejor rendimiento, pero menos conocido en el centro y la diferencia no importa a esta escala); `express-mongo-sanitize` (incompatible con Express 5 porque `req.query` es de solo lectura); se sustituye por esquemas Zod estrictos y `sanitizeFilter` de Mongoose.

## 5. Contraseñas y sesiones

**Decisión**: Argon2id con `@node-rs/argon2` (binarios precompilados, funcionan en Vercel). Sesiones opacas guardadas en MongoDB.
**Por qué no JWT**: un JWT no se puede revocar antes de que caduque; si se retira a un alumno de un curso o se le quita el rol de delegado, el cambio debe aplicarse al instante (P4).
**Contraseñas filtradas**: se consulta la API de rangos de Have I Been Pwned, que solo recibe los 5 primeros caracteres del hash SHA-1, nunca la contraseña.

## 6. Correo de invitaciones

**Situación**: Resend ofrece 3.000 correos al mes y 100 al día gratis ([precios](https://resend.com/pricing)), pero exige verificar un dominio propio para enviar a cualquier destinatario.
**Propuesta**: Gmail dedicado con SMTP y contraseña de aplicación mediante Nodemailer, detrás de una interfaz `Mailer` que permite cambiar de proveedor sin tocar el resto del código. Si se superase el límite diario, las invitaciones quedan en cola y un cron diario las envía.
**Confirmado** por el usuario el 2026-12-05: opción gratuita.

## 7. Versión de Node.js

**Decisión**: Node.js 24 LTS.
**Por qué**: la página de versiones de Node.js lista 22, 24 y 26 como LTS ([releases](https://nodejs.org/en/about/releases/)). Se elige la 24 por madurez y compatibilidad de librerías; en la tarea de arranque se comprueba qué versiones admite Vercel y, si ya ofrece la 26, se valora usarla.

## 8. Tests

**Decisión**: Vitest para unitarios e integración, Supertest contra la app Express y `mongodb-memory-server` para usar un MongoDB real en cada ejecución.
**Por qué**: probar contra un MongoDB real detecta errores de índices y consultas que un mock oculta. Vitest es rápido y comparte configuración con el frontend.

## 9. Fechas y zona horaria

**Decisión**: las entradas guardan la fecha como texto `YYYY-MM-DD` y la hora opcional como `HH:mm`, siempre en hora de Madrid. Las marcas de auditoría se guardan en UTC.
**Por qué**: un examen "el 12 de marzo a las 9:00" no debe moverse con los cambios de horario de verano ni según la zona horaria del móvil.

## 10. Feed iCal

**Decisión**: cada usuario puede generar un enlace secreto `/api/ical/<token>.ics`, revocable, de solo lectura.
**Por qué**: Google Calendar y Outlook no pueden enviar la cookie de sesión. El token se guarda como hash y se puede regenerar si se filtra.

## 11. Festivos y calendario escolar

**Decisión**: el calendario escolar es un dato editable por curso académico, no un valor fijo en el código. Se precarga con las fechas oficiales y la administración las revisa.
**Datos de 2026-2027** (fuentes secundarias, a contrastar con la resolución oficial de la Conselleria antes de usarlas): el curso va del 9 de septiembre de 2026 al 18 de junio de 2027 en Bachillerato y FP; vacaciones de Navidad del 22 de diciembre de 2026 al 6 de enero de 2027 y de Pascua del 25 de marzo al 5 de abril de 2027; días no lectivos el 9 y el 12 de octubre, el 8 de diciembre y el 19 de marzo ([El Debate](https://www.eldebate.com/espana/comunidad-valenciana/20260612/curso-escolar-20262027-empezara-9-septiembre-acabara-18-junio-comunidad-valenciana_428112.html)). Cada municipio dispone además de tres días de libre disposición.
**Villena 2026** ([calendario laboral de Villena](https://www.cuestioneslaborales.es/calendario-laboral/2026/comunidad-valenciana/villena/)): locales el 13 de abril (San Vicente) y el 10 de septiembre (día posterior a las fiestas patronales). Las fiestas locales de 2027 aún no estaban publicadas ([Villena 2027](https://www.cuestioneslaborales.es/calendario-laboral/2027/comunidad-valenciana/villena/)).
**Consecuencia**: la precarga se hace con un fichero de datos versionado (`data/school-calendar-2026-2027.json`) con su fuente oficial enlazada, y cada año se actualiza con un PR. El día 8 de diciembre de 2026 es no lectivo y el 22 de diciembre empiezan las vacaciones de Navidad.
