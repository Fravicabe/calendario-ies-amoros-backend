import express, { type Router } from 'express';
import { clientIp, parseBody } from '../../lib/validation.js';
import { listMyCourses } from '../courses/my-courses.js';
import { changePassword, type AccountDeps } from './account.service.js';
import { activateAccount } from './invitation.service.js';
import { login } from './login.service.js';
import { clearSessionCookie, getAuth, setSessionCookie } from './middleware.js';
import {
  activateBody,
  changePasswordBody,
  loginBody,
  twoFactorDisableBody,
  twoFactorEnableBody,
  twoFactorSetupBody,
} from './schemas.js';
import {
  disableTwoFactor,
  enableTwoFactor,
  startTwoFactorSetup,
  twoFactorStatus,
} from './two-factor.service.js';
import { revokeSession, type AuthUser } from './session.service.js';

const publicUser = (user: AuthUser) => ({ ...user, id: user.id.toString() });

/**
 * Rutas de autenticación. Necesitan delante `loadSession` y `csrfProtection`
 * (los monta `createApiRouter`).
 */
export function createAuthRouter(deps: AccountDeps): Router {
  const router = express.Router();

  router.post('/auth/login', async (req, res) => {
    const { email, password, code } = parseBody(loginBody, req.body);
    const result = await login({ email, password, code, ip: clientIp(req) }, deps);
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
    const passwords = parseBody(changePasswordBody, req.body);
    const session = await changePassword(auth.user.id, passwords, deps);
    setSessionCookie(res, session.token, session.expiresAt);
    res.json({ csrfToken: session.csrfToken });
  });

  // Verificación en dos pasos (TOTP) del personal.
  router.get('/auth/2fa', async (req, res) => {
    res.json(await twoFactorStatus(getAuth(req).user.id));
  });

  router.post('/auth/2fa/setup', async (req, res) => {
    const auth = getAuth(req);
    const { password } = parseBody(twoFactorSetupBody, req.body);
    res.json(await startTwoFactorSetup(auth.user, password, deps));
  });

  router.post('/auth/2fa/enable', async (req, res) => {
    const auth = getAuth(req);
    const { code } = parseBody(twoFactorEnableBody, req.body);
    res.json(await enableTwoFactor(auth.user.id, code, deps));
  });

  router.post('/auth/2fa/disable', async (req, res) => {
    const auth = getAuth(req);
    const body = parseBody(twoFactorDisableBody, req.body);
    await disableTwoFactor(auth.user.id, body, deps);
    res.status(204).end();
  });

  return router;
}
