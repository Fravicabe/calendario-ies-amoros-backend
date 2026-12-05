import { describe, expect, it } from 'vitest';
import { SERVICE_NAME } from '../../src/lib/version.js';

describe('SERVICE_NAME', () => {
  it('identifica al servicio en logs y salud', () => {
    expect(SERVICE_NAME).toBe('calendario-ies-amoros-backend');
  });
});
