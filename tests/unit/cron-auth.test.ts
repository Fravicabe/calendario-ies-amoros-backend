import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/lib/errors.js';
import { requireCronSecret } from '../../src/modules/cron/auth.js';

// Solo datos inventados.
const SECRET = 's'.repeat(32);

function run(authorization: string | undefined) {
  const next = vi.fn();
  const req = { get: (name: string) => (name === 'authorization' ? authorization : undefined) };
  const call = () => requireCronSecret(SECRET)(req as unknown as Request, {} as Response, next);
  return { call, next };
}

describe('requireCronSecret', () => {
  it('deja pasar solo `Bearer <secreto>`', () => {
    const ok = run(`Bearer ${SECRET}`);
    ok.call();
    expect(ok.next).toHaveBeenCalledOnce();
  });

  it.each([undefined, '', 'Bearer', `Bearer ${SECRET} `, `bearer ${SECRET}`, SECRET, 'Bearer x'])(
    'rechaza %j con 401',
    (header) => {
      const bad = run(header);
      expect(bad.call).toThrow(AppError);
      expect(bad.call).toThrow(expect.objectContaining({ status: 401 }) as Error);
      expect(bad.next).not.toHaveBeenCalled();
    },
  );
});
