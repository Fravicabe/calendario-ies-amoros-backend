import express, { type Router } from 'express';
import type { ClockDeps } from './lib/academic-year-guard.js';
import { RATE_LIMITS } from './lib/rate-limit.js';
import { createRequestLimiter } from './lib/request-limit.js';
import type { AccountDeps } from './modules/auth/account.service.js';
import type { InvitationDeps } from './modules/auth/invitation.service.js';
import { csrfProtection, loadSession } from './modules/auth/middleware.js';
import { createAuthRouter } from './modules/auth/routes.js';
import { createCronRouter, type CronDeps } from './modules/cron/routes.js';
import { createSetupRouter, type SetupDeps } from './modules/setup/routes.js';
import { createCoursesRouter } from './modules/courses/routes.js';
import { createEnrollmentsRouter } from './modules/enrollments/routes.js';
import { createEntriesRouter } from './modules/entries/routes.js';
import { createIcalRouter, type IcalDeps } from './modules/ical/routes.js';
import { createLegacyRouter } from './modules/legacy/routes.js';
import { createWorkloadRouter } from './modules/workload/routes.js';
import { createSchoolCalendarRouter } from './modules/school-calendar/routes.js';
import { createSettingsRouter } from './modules/settings/routes.js';
import { createStatsRouter } from './modules/stats/routes.js';
import { createSubjectsRouter } from './modules/subjects/routes.js';
import { createAdminsRouter } from './modules/users/admins.routes.js';
import { createTeachersRouter } from './modules/users/routes.js';

export interface ApiDeps
  extends
    AccountDeps,
    InvitationDeps,
    IcalDeps,
    ClockDeps,
    Pick<CronDeps, 'cronSecret' | 'backupStore'>,
    Pick<SetupDeps, 'setupSecret'> {
  /** Origen del frontend: protección CSRF y enlaces de invitación. */
  appOrigin: string;
  /** Conecta con MongoDB (la conexión se reutiliza entre peticiones). */
  connect: () => Promise<unknown>;
}

/** Todas las rutas de la API salvo `/health`, que no necesita base de datos. */
export function createApiRouter(deps: ApiDeps): Router {
  const router = express.Router();
  router.use(async (_req, _res, next) => {
    await deps.connect();
    next();
  });
  router.use(createRequestLimiter(RATE_LIMITS.apiRequestsPerIp, deps.pepper));
  router.use(loadSession(deps));
  router.use(csrfProtection(deps.appOrigin));
  router.use(createAuthRouter(deps));
  router.use(createSetupRouter(deps));
  router.use(createCoursesRouter(deps));
  router.use(createSubjectsRouter(deps));
  router.use(createTeachersRouter(deps));
  router.use(createAdminsRouter(deps));
  router.use(createSettingsRouter());
  router.use(createEnrollmentsRouter(deps));
  router.use(createSchoolCalendarRouter(deps));
  router.use(createEntriesRouter(deps));
  router.use(createWorkloadRouter());
  router.use(createStatsRouter(deps));
  router.use(createIcalRouter(deps));
  router.use(createLegacyRouter());
  router.use(createCronRouter(deps));
  return router;
}
