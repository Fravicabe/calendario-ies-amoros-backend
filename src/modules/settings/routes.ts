import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { parseBody } from '../../lib/validation.js';
import { getAuth } from '../auth/middleware.js';
import { updateSettingsBody } from './schemas.js';
import { getSettingsView, undoLastChange, updateSettings } from './service.js';

export function createSettingsRouter(): Router {
  const router = express.Router();

  router.get('/settings', async (req, res) => {
    authorize(await getActor(req), { action: 'settings:read' });
    res.json(await getSettingsView());
  });

  router.patch('/settings', async (req, res) => {
    authorize(await getActor(req), { action: 'settings:update' });
    const body = parseBody(updateSettingsBody, req.body);
    res.json(await updateSettings(body, getAuth(req).user.id));
  });

  router.post('/settings/undo', async (req, res) => {
    authorize(await getActor(req), { action: 'settings:update' });
    res.json(await undoLastChange(getAuth(req).user.id));
  });

  return router;
}
