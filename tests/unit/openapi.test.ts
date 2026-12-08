import { describe, expect, it, vi } from 'vitest';
import type { Router } from 'express';
import { createAuthRouter } from '../../src/modules/auth/routes.js';
import { MemoryMailer } from '../../src/lib/mailer.js';
import { createCoursesRouter } from '../../src/modules/courses/routes.js';
import { createEnrollmentsRouter } from '../../src/modules/enrollments/routes.js';
import { createEntriesRouter } from '../../src/modules/entries/routes.js';
import { createCronRouter } from '../../src/modules/cron/routes.js';
import { createIcalRouter } from '../../src/modules/ical/routes.js';
import { createLegacyRouter } from '../../src/modules/legacy/routes.js';
import { createWorkloadRouter } from '../../src/modules/workload/routes.js';
import { createSchoolCalendarRouter } from '../../src/modules/school-calendar/routes.js';
import { createSettingsRouter } from '../../src/modules/settings/routes.js';
import { createSubjectsRouter } from '../../src/modules/subjects/routes.js';
import { createTeachersRouter } from '../../src/modules/users/routes.js';
import { buildOpenApiDocument } from '../../src/openapi/document.js';
import { MemoryBackupStore } from '../helpers/backup-store.js';

const doc = buildOpenApiDocument('1.2.3');

/** Rutas reales del router de Express: `GET /auth/me`, etc. */
function routesOf(router: Router): string[] {
  return router.stack.flatMap((layer) => {
    const route = layer.route as { path: string; methods: Record<string, boolean> } | undefined;
    if (!route) return [];
    return Object.keys(route.methods).map(
      (m) => `${m.toUpperCase()} ${route.path.replace(/:(\w+)/g, '{$1}')}`,
    );
  });
}

function documented(prefix: string): string[] {
  return Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    path.startsWith(prefix)
      ? Object.keys(item as object).map((method) => `${method.toUpperCase()} ${path}`)
      : [],
  );
}

describe('contrato OpenAPI (T018)', () => {
  it('es OpenAPI 3.1 con la versión del paquete y las rutas bajo /api/v1', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.version).toBe('1.2.3');
    expect(doc.servers).toEqual([{ url: '/api/v1' }]);
  });

  it('documenta exactamente las rutas de autenticación que existen', () => {
    const router = createAuthRouter({
      pepper: 'p'.repeat(32),
      fetch: vi.fn(),
      logger: { warn: vi.fn() },
    });
    expect(documented('/auth/').sort()).toEqual(routesOf(router).sort());
  });

  it('documenta exactamente las rutas de organización, ajustes, alumnado y calendario', () => {
    const invitationDeps = {
      pepper: 'p'.repeat(32),
      appOrigin: 'https://calendario.example.test',
      mailer: new MemoryMailer(),
      logger: { warn: vi.fn() },
    };
    const routers = [
      createCoursesRouter(),
      createSettingsRouter(),
      createSchoolCalendarRouter(),
      createSubjectsRouter(),
      createTeachersRouter(invitationDeps),
      createEnrollmentsRouter(invitationDeps),
      createEntriesRouter(),
      createWorkloadRouter(),
      createIcalRouter(invitationDeps),
      createLegacyRouter(),
      createCronRouter({
        ...invitationDeps,
        cronSecret: 'c'.repeat(32),
        backupStore: new MemoryBackupStore(),
      }),
    ];
    const documentedPaths = [
      '/courses',
      '/subjects',
      '/teachers',
      '/users/',
      '/settings',
      '/invitations',
      '/school-calendar',
      '/calendar',
      '/entries',
      '/ical/',
      '/cron/',
      '/legacy/',
    ].flatMap(documented);
    expect(documentedPaths.sort()).toEqual(routers.flatMap(routesOf).sort());
  });

  it('los cuerpos son estrictos: rechazan campos que no están en el contrato', () => {
    const schemas = doc.components?.schemas ?? {};
    for (const name of ['LoginRequest', 'ActivateRequest', 'ChangePasswordRequest']) {
      expect(schemas[name]).toMatchObject({ type: 'object', additionalProperties: false });
    }
  });

  it('las rutas que modifican datos con sesión exigen cookie y token CSRF', () => {
    expect(doc.paths?.['/auth/logout']?.post?.security).toEqual([{ session: [], csrf: [] }]);
    expect(doc.paths?.['/auth/password']?.post?.security).toEqual([{ session: [], csrf: [] }]);
    expect(doc.components?.securitySchemes).toMatchObject({
      session: { type: 'apiKey', in: 'cookie', name: '__Host-sid' },
      csrf: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
    });
  });

  it('los errores usan el esquema común', () => {
    const login = doc.paths?.['/auth/login']?.post?.responses ?? {};
    expect(Object.keys(login).sort()).toEqual(['200', '400', '401', '403', '429']);
    expect(login['401']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
    });
  });
});
