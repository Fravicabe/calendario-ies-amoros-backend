import express, { type Request, type Router } from 'express';
import { getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { getAuth } from '../auth/middleware.js';
import { MAX_IMAGE_BYTES } from './image.js';
import {
  addPhoto,
  approveItem,
  deletePhoto,
  getItem,
  getPhoto,
  listItems,
  proposeItem,
  registerCourses,
  registerItem,
  registerStudents,
  rejectItem,
  retireItem,
  updateItem,
  withdrawItem,
  type LegacyContext,
} from './items.service.js';
import { availableSummary, legacyStats, ranking } from './stats.service.js';
import {
  cancelRequest,
  handOver,
  listItemRequests,
  listLoans,
  myLegacy,
  requestItem,
  returnLoan,
  studentHistory,
} from './loans.service.js';
import {
  approveItemBody,
  handoverBody,
  listLoansQuery,
  summaryQuery,
  requestItemBody,
  returnLoanBody,
  createItemBody,
  listItemsQuery,
  reasonBody,
  registerItemBody,
  updateItemBody,
} from './schemas.js';

/** Quién pide y cuándo. Primero la sesión (401), después el cuerpo. */
async function contextOf(req: Request): Promise<LegacyContext> {
  const auth = getAuth(req);
  return { actor: await getActor(req), userId: auth.user.id, now: new Date() };
}

const itemId = (req: Request) => parseIdParam(req.params.id);

/** Legado (spec 002): objetos, fotos y aprobación. */
export function createLegacyRouter(): Router {
  const router = express.Router();

  router.get('/legacy/items', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await listItems(ctx, parseQuery(listItemsQuery, req.query)));
  });

  router.post('/legacy/items', async (req, res) => {
    const ctx = await contextOf(req);
    res.status(201).json(await proposeItem(ctx, parseBody(createItemBody, req.body)));
  });

  router.post('/legacy/items/register', async (req, res) => {
    const ctx = await contextOf(req);
    res.status(201).json(await registerItem(ctx, parseBody(registerItemBody, req.body)));
  });

  router.get('/legacy/register/courses', async (req, res) => {
    res.json(await registerCourses(await contextOf(req)));
  });

  router.get('/legacy/register/courses/:id/students', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await registerStudents(ctx, itemId(req)));
  });

  router.get('/legacy/items/:id', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await getItem(ctx, itemId(req)));
  });

  router.patch('/legacy/items/:id', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await updateItem(ctx, itemId(req), parseBody(updateItemBody, req.body)));
  });

  router.post('/legacy/items/:id/approve', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await approveItem(ctx, itemId(req), parseBody(approveItemBody, req.body)));
  });

  router.post('/legacy/items/:id/reject', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await rejectItem(ctx, itemId(req), parseBody(reasonBody, req.body).reason));
  });

  router.post('/legacy/items/:id/withdraw', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await withdrawItem(ctx, itemId(req)));
  });

  router.post('/legacy/items/:id/retire', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await retireItem(ctx, itemId(req), parseBody(reasonBody, req.body).reason));
  });

  // La foto va como binario en el cuerpo (no en JSON con base64, que ocupa un 33 % más).
  router.put(
    '/legacy/items/:id/photos',
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_IMAGE_BYTES }),
    async (req, res) => {
      const ctx = await contextOf(req);
      res.status(201).json(await addPhoto(ctx, itemId(req), req.body));
    },
  );

  router.delete('/legacy/items/:id/photos/:photoId', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await deletePhoto(ctx, itemId(req), parseIdParam(req.params.photoId)));
  });

  router.get('/legacy/photos/:id', async (req, res) => {
    const ctx = await contextOf(req);
    const photo = await getPhoto(ctx, itemId(req));
    // Helmet ya pone `nosniff` y CSP `default-src 'none'`: aunque alguien colara otro tipo
    // de fichero, el navegador no lo ejecutaría.
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('Content-Disposition', 'inline');
    res.send(photo.data);
  });

  // --- Peticiones, entregas y devoluciones (L3, L4, RF-L03) ---

  router.post('/legacy/items/:id/requests', async (req, res) => {
    const ctx = await contextOf(req);
    const { reason } = parseBody(requestItemBody, req.body);
    res.status(201).json(await requestItem(ctx, itemId(req), reason));
  });

  router.get('/legacy/items/:id/requests', async (req, res) => {
    const ctx = await contextOf(req);
    res.json({ items: await listItemRequests(ctx, itemId(req)) });
  });

  router.delete('/legacy/requests/:id', async (req, res) => {
    const ctx = await contextOf(req);
    await cancelRequest(ctx, itemId(req));
    res.status(204).end();
  });

  router.post('/legacy/items/:id/handover', async (req, res) => {
    const ctx = await contextOf(req);
    res.status(201).json(await handOver(ctx, itemId(req), parseBody(handoverBody, req.body)));
  });

  router.post('/legacy/loans/:id/return', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await returnLoan(ctx, itemId(req), parseBody(returnLoanBody, req.body)));
  });

  router.get('/legacy/loans', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await listLoans(ctx, parseQuery(listLoansQuery, req.query).status));
  });

  router.get('/legacy/me', async (req, res) => {
    res.json(await myLegacy(await contextOf(req)));
  });

  router.get('/legacy/students/:id/history', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await studentHistory(ctx, itemId(req)));
  });

  // --- Calendario, panel y ranking (L5, RF-L04, RF-L06) ---

  router.get('/legacy/summary', async (req, res) => {
    const ctx = await contextOf(req);
    res.json(await availableSummary(ctx, parseQuery(summaryQuery, req.query).courseId));
  });

  router.get('/legacy/stats', async (req, res) => {
    res.json(await legacyStats(await contextOf(req)));
  });

  router.get('/legacy/ranking', async (req, res) => {
    await contextOf(req);
    res.json(await ranking());
  });

  return router;
}
