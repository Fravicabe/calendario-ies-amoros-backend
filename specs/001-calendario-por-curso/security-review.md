# Revisión de seguridad del backend (T038)

Fecha: 2026-12-05. Alcance: todo `src/` del backend tras la fase 7 (T001-T037). Referencia: OWASP ASVS 4.0.3, nivel 2. Método: lectura del código módulo a módulo, `npm audit` y tests nuevos que recorren todas las rutas del contrato OpenAPI.

## Resultado

No hay vulnerabilidades graves abiertas. Se ha corregido un fallo de severidad media (límites de intentos saltables con peticiones simultáneas) y se han ajustado dos límites que podían dejar sin servicio al centro entero. Quedan riesgos aceptados y mejoras recomendadas al final.

## Cambios hechos en esta revisión

| # | Hallazgo | Severidad | Corrección |
| --- | --- | --- | --- |
| 1 | Los límites de intentos (login, cambio de contraseña, invitaciones) se comprobaban y luego se sumaban en dos pasos. Muchas peticiones simultáneas podían pasar todas la comprobación antes de sumar y probar más contraseñas de las permitidas (ASVS 2.2.1, 11.1.4). | Media | `attemptLimit` suma de forma atómica **antes** de comprobar la contraseña. Un acierto devuelve su intento a la IP. Test: 12 intentos simultáneos solo comprueban 5 contraseñas. |
| 2 | Todo el alumnado puede salir a Internet por la misma IP pública (red de la Conselleria). Con 20 fallos de login por IP cada 15 min y 300 peticiones por minuto, un aula entera podía quedarse bloqueada. | Media (disponibilidad) | Login por IP: 60 fallos cada 15 min. API por IP: 600 peticiones por minuto. El límite por cuenta (5 cada 15 min) sigue igual y es el que protege cada cuenta. |
| 3 | Cambiar la contraseña con la actual correcta pero una nueva filtrada gastaba intentos. | Baja | El contador se reinicia en cuanto la contraseña actual es correcta. |

## Comprobación por capítulos de ASVS (nivel 2)

| Capítulo | Estado | Dónde |
| --- | --- | --- |
| V1 Arquitectura | Cumple. Autorización centralizada en `src/authz` con cobertura del 100 %; secretos solo en variables de entorno validadas al arrancar. | `src/authz`, `src/config/env.ts` |
| V2 Autenticación | Cumple. Mínimo 12 caracteres, máximo 128, sin reglas de composición, rechazo de contraseñas filtradas (HIBP con k-anonimato), Argon2id con parámetros de OWASP, límites por cuenta e IP, mismo tiempo y mismo error exista o no la cuenta. | `src/modules/auth` |
| V3 Sesiones | Cumple. Token opaco de 256 bits, solo su HMAC en la base de datos, cookie `__Host-` HttpOnly, Secure, SameSite=Lax; caducidad absoluta y por inactividad según rol; cierre de todas las sesiones al cambiar la contraseña; nueva sesión al entrar (sin fijación). | `session.service.ts`, `middleware.ts` |
| V4 Control de acceso | Cumple. Permisos recalculados en cada petición; recursos ajenos responden 404; test que recorre todas las rutas del contrato sin sesión (401) y las tareas programadas con sesión (401). | `can.ts`, `tests/integration/security.test.ts` |
| V5 Validación y codificación | Cumple. Zod en toda entrada (objetos estrictos), `sanitizeFilter` y `strictQuery` en Mongoose, `$eq` explícito en valores del cliente, iCal con escapado anti-inyección, correos solo en texto plano. Tests de inyección NoSQL en login, activación, iCal, entradas y alumnado. | `src/lib/mongo.ts`, `ics.ts` |
| V7 Errores y registros | Cumple. Errores con código estable y sin trazas; logs sin cookies, contraseñas, tokens, correos ni el token iCal de la URL. | `create-app.ts`, `logger.ts` |
| V8 Protección de datos | Cumple. `Cache-Control: no-store`; copia semanal en almacén privado sin contraseñas ni tokens; notas personales nunca salen en el enlace iCal. | `backup/`, `ical/` |
| V9 Comunicaciones | Cumple. HSTS de 2 años con preload; SMTP con TLS obligatorio; Atlas con TLS. | `create-app.ts`, `mailer.ts` |
| V13 API | Cumple. CSRF con origen y token sincronizado en toda petición que modifica datos (test sobre todas las rutas); sin CORS; cuerpos de 100 KB como máximo; límite de peticiones por IP. | `middleware.ts`, `routes.ts` |
| V14 Configuración | Cumple. Helmet con CSP `default-src 'none'`, `frame-ancestors 'none'`, sin `X-Powered-By`; `npm audit` sin vulnerabilidades; Dependabot, CodeQL y revisión de dependencias en el CI. | `.github/` |

## Riesgos aceptados

- **Bloqueo de cuentas a propósito**: cualquiera que conozca un correo puede bloquear esa cuenta 15 minutos con 5 intentos fallidos. Es el precio de frenar la adivinación de contraseñas y se desbloquea sola.
- **HIBP no disponible**: si el servicio no responde, la contraseña se acepta y se registra un aviso, para no impedir el alta.
- **El token CSRF se guarda en claro** en la sesión: por sí solo no da acceso (hace falta además la cookie).
- **IPs en los logs**: pino-http registra la IP de cada petición, útil para investigar abusos. Los logs de Vercel se borran solos.
- **Identificadores en mayúsculas**: se aceptan por formato, pero no coinciden con los permisos y la petición se rechaza (falla cerrada).
- **Primera configuración** (`/setup/admin`): es una ruta pública mientras exista `SETUP_SECRET` y no haya ninguna cuenta de administración activa. Se protege con el secreto (32 caracteres o más, comparado en tiempo constante), 10 intentos por IP y hora, la comprobación de origen y los dominios de la Conselleria. Esa primera cuenta puede ser de alumnado (`@alu.edu.gva.es`) porque quien mantiene la aplicación es un alumno; se cede desde el panel (`/admins`): se invita a jefatura (solo `@edu.gva.es`) y después se retira la cuenta provisional. Nunca se puede retirar la última cuenta de administración activa. El enlace no se envía por correo ni se registra en los logs. En cuanto se activa la cuenta deja de funcionar; aun así, conviene quitar `SETUP_SECRET` de Vercel después.

## Recomendaciones para más adelante

1. **Recuperar la contraseña**: ahora una cuenta activa que la olvida no tiene forma de recuperarla. Propuesta: que el tutor o la administración puedan "reiniciar la cuenta" (vuelve a invitada y recibe un enlace nuevo), con registro de quién lo hizo.
2. **Segundo factor**: HECHO (2026-12-08). Verificación en dos pasos opcional con TOTP (RFC 6238) para el personal; ver «Verificación en dos pasos» más abajo.
3. **`/security-review`**: no se ha ejecutado en esta revisión para ahorrar uso; conviene lanzarlo sobre el PR antes de la entrega.
4. **`@vercel/blob`** está fijado a 2.4.0: subirlo cuando sus dependencias corrijan la vulnerabilidad de `zod`.

## Verificación en dos pasos (2026-12-08)

Para el personal (profesorado, jefatura y administración), opcional y recomendada para la administración. Sin correo, así que no depende del SMTP.

- **TOTP estándar** (RFC 6238: HMAC-SHA1, 6 dígitos, 30 s), implementado sobre `node:crypto` sin dependencias nuevas y probado con los vectores del RFC. Funciona con cualquier aplicación de autenticación.
- **Secreto cifrado** con AES-256-GCM y una clave derivada del pepper (HKDF): una copia de la base de datos no permite generar códigos. Nunca sale por la API (`select: false` y fuera de `toJSON`).
- **Sin reutilización**: se guarda el último paso aceptado y la actualización es condicional y atómica; el mismo código no entra dos veces ni con peticiones simultáneas.
- **Límite propio**: 5 códigos fallidos cada 15 minutos por cuenta, además de los del login.
- **Activar** pide la contraseña actual y confirmar un código; **desactivar** pide la contraseña y un código: una sesión robada no basta para quitarlo.
- **Recuperación**: 8 códigos de un solo uso (40 bits), guardados como HMAC. Si se pierden el móvil y los códigos, la administración puede quitar el doble factor (`DELETE /users/{id}/2fa`).
- **Sin enumeración**: con contraseña incorrecta la respuesta es la misma (`INVALID_CREDENTIALS`) tenga o no doble factor; `TWO_FACTOR_REQUIRED` solo aparece tras acertar la contraseña.

**Revisión `/security-review` (2026-12-08)** del backend (#56) y del frontend (#42): sin hallazgos de severidad alta ni media. Corregido de paso: las rutas `/auth/2fa/*` comprobaban el cuerpo antes que la sesión (400 en vez de 401 sin sesión); ahora la sesión va primero, como en el resto de la API.

Pendiente (endurecimiento, no vulnerabilidad): cerrar las demás sesiones al activar el doble factor, y hacerlo obligatorio para la administración cuando todas las cuentas lo tengan.
