import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { pageQuery } from '../../lib/pagination.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import type { InvitationDeps } from '../auth/invitation.service.js';
import { getAuth } from '../auth/middleware.js';
import { listAdmins, removeAdmin } from './admins.service.js';
import { createAdminBody } from './schemas.js';
import { createStaffAccount } from './teachers.service.js';

/**
 * Cuentas de administración: invitar a otra persona y retirar una cuenta, también la
 * propia. Así quien configura la aplicación puede cederla a jefatura.
 */
export function createAdminsRouter(deps: InvitationDeps): Router {
  const router = express.Router();

  router.get('/admins', async (req, res) => {
    authorize(await getActor(req), { action: 'admin:list' });
    res.json(await listAdmins(parseQuery(pageQuery, req.query)));
  });

  router.post('/admins', async (req, res) => {
    authorize(await getActor(req), { action: 'admin:create' });
    const body = parseBody(createAdminBody, req.body);
    const { teacher: admin, invitation } = await createStaffAccount(
      body,
      'admin',
      getAuth(req).user.id,
      deps,
    );
    res.status(201).json({ admin, invitation });
  });

  router.delete('/admins/:id', async (req, res) => {
    authorize(await getActor(req), { action: 'admin:remove' });
    await removeAdmin(parseIdParam(req.params.id));
    res.status(204).end();
  });

  return router;
}
