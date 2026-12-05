# Constitución del Calendario IES Hermanos Amorós

Siete principios que todo cambio debe cumplir. Un PR que incumpla uno no se fusiona, aunque funcione.
Esta constitución es idéntica en los repositorios `calendario-ies-amoros-backend` y `calendario-ies-amoros-frontend`.

## Principios

### I. Seguridad por defecto

- Se sigue el OWASP Top 10 y, como referencia de verificación, OWASP ASVS nivel 2.
- Toda autorización se comprueba en la API, nunca solo en el navegador. Cada petición verifica rol, curso y asignatura.
- Contraseñas con Argon2id o bcrypt. Sesiones en cookies `HttpOnly`, `Secure` y `SameSite`, con protección CSRF.
- Toda entrada se valida con esquemas en el servidor. Se bloquea la inyección en consultas de MongoDB.
- Cabeceras de seguridad (CSP, HSTS), CORS restringido al dominio propio y límite de intentos en login y registro.
- Ningún secreto en el repositorio. Dependabot, escaneo de secretos y CodeQL activados.

### II. Privacidad de los datos del alumnado

- Se cumple el RGPD y la LOPDGDD: solo se guardan los datos imprescindibles (nombre, correo del centro, cursos, asignaturas).
- Solo se aceptan correos `@alu.edu.gva.es` para alumnos. Un alumno solo ve los cursos a los que pertenece.
- Los registros de actividad no guardan contraseñas, tokens ni datos personales innecesarios.

### III. Tests primero, CI que bloquea (NO NEGOCIABLE)

- Cada funcionalidad empieza por sus tests: unitarios, de integración de la API y end-to-end de los flujos principales.
- Cobertura mínima del 80 % en líneas y ramas, y del 100 % en autenticación y permisos.
- La rama `main` está protegida: no se fusiona nada sin CI en verde (lint, tipos, tests, auditoría de dependencias) y sin revisión del PR.

### IV. Calidad profesional del código

- TypeScript en modo estricto en frontend y backend. ESLint y Prettier sin avisos.
- Commits con Conventional Commits, una rama por tarea y PRs pequeños.
- Versionado semántico y `CHANGELOG` generado a partir de los commits.

### V. Accesible y usable en el móvil

- Cumple WCAG 2.1 nivel AA: contraste, teclado, lectores de pantalla.
- Diseño mobile-first, porque el alumnado lo consultará sobre todo desde el móvil.
- Identidad visual inspirada en la web del IES Hermanos Amorós (colores, tipografía, tono), sin copiar logotipos sin permiso.

### VI. Coste cero y simplicidad

- Todo se despliega en planes gratuitos (por ejemplo Vercel y MongoDB Atlas M0).
- Stack fijado: React en el frontend, API en Node.js, MongoDB como base de datos. Añadir otra pieza exige justificarla en el plan.
- Se prefiere la solución más simple que cumpla la especificación.

### VII. La especificación manda

- Ningún código sin especificación, plan y tareas aprobados.
- Si el código y la especificación discrepan, se corrige uno de los dos en el mismo PR.

## Organización en dos repositorios

- `calendario-ies-amoros-backend`: API Node.js, modelo de datos y contrato OpenAPI. Es la fuente de verdad del contrato de la API.
- `calendario-ies-amoros-frontend`: aplicación React. Consume la API solo a través del contrato publicado.
- La constitución y las especificaciones (`specs/`) se mantienen idénticas en ambos repositorios. Un cambio en ellas se aplica en los dos con PRs enlazados. El plan y las tareas de cada repositorio son propios.
- Un cambio incompatible en el contrato de la API sube la versión mayor del backend y requiere el PR correspondiente en el frontend.

## Gobierno

La constitución solo cambia mediante un PR que explique el motivo y suba la versión: mayor si se elimina o rompe un principio, menor si se añade uno, parche si se aclara texto. Todo PR y revisión comprueba que se cumple.

**Versión**: 1.0.0 | **Ratificada**: 2026-12-05 | **Última modificación**: 2026-12-05
