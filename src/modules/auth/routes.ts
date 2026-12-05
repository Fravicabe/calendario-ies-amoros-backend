import express, { type Router } from 'express';
import { z } from 'zod';
import { clientIp, parseBody } from '../../lib/validation.js';
import { listMyCourses } from '../courses/my-courses.js';
import { changePassword, type AccountDeps } from './account.service.js';
import { activateAccount } from './invitation.service.js';
import { login } from './login.service.js';
import { clearSessionCookie, getAuth, setSessionCookie } from './middleware.js';
import { PASSWORD_MAX_LENGTH } from './password.js';
import { revokeSession, type AuthUser } from './session.service.js';

const loginBody = z.strictObject({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

const passwordBody = z.strictObject({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  // La longitud se comprueba en la política para dar un error concreto.
  newPassword: z.string(),
});

const activateBody = z.strictObject({
  // 32 bytes en base64url.
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: z.string(),
});

const publicUser = (user: AuthUser) => ({ ...user, id: user.id.toString() });

/**
 * Rutas de autenticación. Necesitan delante `loadSession` y `csrfProtection`
 * (los monta `createApiRouter`).
 */
export function createAuthRouter(deps: AccountDeps): Router {
  const router = express.Router();

  router.post('/auth/login', async (req, res) => {
    const { email, password } = parseBody(loginBody, req.body);
    const result = await login({ email, password, ip: clientIp(req) }, deps);
    // Una sesión anterior en este navegador se cierra: evita la fijación de sesión.
    if (req.auth) await revokeSession(req.auth.token, deps);
    setSessionCookie(res, result.token, result.expiresAt);
    res.json({ user: publicUser(result.user), csrfToken: result.csrfToken });
  });

  router.post('/auth/activate', async (req, res) => {
    const body = parseBody(activateBody, req.body);
    const result = await activateAccount(body, deps);
    if (req.auth) await revokeSession(req.auth.token, deps);
    setSessionCookie(res, result.token, result.expiresAt);
    res.json({ user: publicUser(result.user), csrfToken: result.csrfToken });
  });

  router.post('/auth/logout', async (req, res) => {
    const auth = getAuth(req);
    await revokeSession(auth.token, deps);
    clearSessionCookie(res);
    res.status(204).end();
  });

  router.get('/auth/me', async (req, res) => {
    const auth = getAuth(req);
    res.json({
      user: publicUser(auth.user),
      csrfToken: auth.csrfToken,
      courses: await listMyCourses(auth.user),
    });
  });

  router.post('/auth/password', async (req, res) => {
    const auth = getAuth(req);
    const passwords = parseBody(passwordBody, req.body);
    const session = await changePassword(auth.user.id, passwords, deps);
    setSessionCookie(res, session.token, session.expiresAt);
    res.json({ csrfToken: session.csrfToken });
  });

  return router;
}
