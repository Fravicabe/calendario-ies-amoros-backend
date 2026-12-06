# Arranque rápido: backend

Requisitos: Node.js 24 (ver `.nvmrc`) y npm. No hace falta instalar MongoDB para los tests: usan uno en memoria.

```bash
git clone https://github.com/Fravicabe/calendario-ies-amoros-backend.git
cd calendario-ies-amoros-backend
npm ci
cp .env.example .env      # rellena los valores; nunca subas .env
npm test                  # tests (requiere descargar MongoDB en memoria la primera vez)
npm run test:cov          # tests con cobertura
npm run dev               # API en http://localhost:3000
```

Variables de entorno (se validan al arrancar):

| Variable | Para qué |
| --- | --- |
| `MONGODB_URI` | Conexión a MongoDB (Atlas en producción). |
| `APP_ORIGIN` | Dominio del frontend; se comprueba en la cabecera `Origin`. |
| `SESSION_PEPPER` | Secreto adicional para los hashes de tokens. |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` | Envío de invitaciones (cuenta de Gmail con contraseña de aplicación). |
| `CRON_SECRET` | Protege las rutas que llama Vercel Cron (`/cron/invitations`, `/cron/backup`). |
| `SETUP_SECRET` | Opcional. Permite crear la primera cuenta de administración desde la pantalla `/configurar` del frontend, solo mientras no haya ninguna activa. Quítalo después. |

La copia semanal necesita un almacén **Vercel Blob privado** conectado al proyecto (pestaña Storage → Create → Blob → Private). Vercel añade solo `BLOB_STORE_ID` y la autenticación OIDC: no hay ningún secreto que copiar. `@vercel/blob` está fijado a la 2.4.0 porque las posteriores arrastran `zod` con una vulnerabilidad conocida (`npm audit`); subirlo cuando se corrija.

Comprobación manual mínima tras arrancar:
1. `npm run seed` crea un administrador, un curso, un profesor y tres alumnos inventados.
2. Inicia sesión como profesor, crea un examen y comprueba que el alumno lo ve en `/api/v1/calendar`.
3. Crea un cuarto examen en la misma semana y comprueba que la API responde 409 con `WORKLOAD_LIMIT_EXCEEDED`.

Otros comandos: `npm run openapi` regenera el contrato `openapi.json` (lo publica el CI como artefacto), y `npm run lint`, `npm run typecheck` y `npm run format:check` son las mismas comprobaciones que el CI.
