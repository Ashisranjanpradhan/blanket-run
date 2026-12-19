import { describe, expect, it } from 'vitest';
import {
  computeLeaseExpiresAt,
  computeUpdatedNeedQty,
  evaluateStopDelivery,
  isLeaseExpired,
} from '../../amplify/functions/lib/dynamo';
import {
  isValidCategory,
  isValidPositiveQty,
  isValidSize,
  MAX_BUNDLE_QTY,
} from '../../amplify/functions/lib/types';

describe('Lease math', () => {
  it('computes future lease timestamp from minutes and base clock', () => {
    const baseMs = Date.UTC(2026, 11, 17, 10, 0, 0);
    const expires = computeLeaseExpiresAt(45, baseMs);
    expect(expires).toBe('2026-12-17T10:45:00.000Z');
  });

  it('falls back to default 45 minutes when input is invalid', () => {
    const baseMs = Date.UTC(2026, 11, 17, 10, 0, 0);
    expect(computeLeaseExpiresAt(0, baseMs)).toBe('2026-12-17T10:45:00.000Z');
    expect(computeLeaseExpiresAt(-10, baseMs)).toBe('2026-12-17T10:45:00.000Z');
  });

  it('detects lease expiry accurately around boundary', () => {
    const expiry = '2026-12-17T10:45:00.000Z';
    const expiryMs = Date.parse(expiry);
    expect(isLeaseExpired(expiry, expiryMs - 1)).toBe(false);
    expect(isLeaseExpired(expiry, expiryMs)).toBe(true);
    expect(isLeaseExpired(expiry, expiryMs + 60_000)).toBe(true);
    expect(isLeaseExpired(undefined, expiryMs)).toBe(false);
  });
});

describe('Shelter need version checks & delivery transitions', () => {
  it('allows delivery when need version is unchanged and openQty > 0', () => {
    const result = evaluateStopDelivery(
      { expectedNeedVersion: 2, qty: 10 },
      { openQty: 15, version: 2 },
    );
    expect(result).toEqual({ status: 'OK' });
  });

  it('flags NEED_CLOSED when need is missing or openQty is 0', () => {
    expect(evaluateStopDelivery({ expectedNeedVersion: 1, qty: 10 }, null).status).toBe(
      'NEED_CLOSED',
    );
    expect(
      evaluateStopDelivery({ expectedNeedVersion: 1, qty: 10 }, { openQty: 0, version: 2 }).status,
    ).toBe('NEED_CLOSED');
  });

  it('flags NEED_LOWERED when shelter need version changed before delivery', () => {
    const result = evaluateStopDelivery(
      { expectedNeedVersion: 1, qty: 10 },
      { openQty: 6, version: 2 },
    );
    expect(result.status).toBe('NEED_LOWERED');
    if (result.status === 'NEED_LOWERED') {
      expect(result.currentOpenQty).toBe(6);
      expect(result.currentVersion).toBe(2);
    }
  });

  it('never lets openQty go negative when computing updated need quantity', () => {
    expect(computeUpdatedNeedQty(15, 10)).toBe(5);
    expect(computeUpdatedNeedQty(6, 10)).toBe(0);
    expect(computeUpdatedNeedQty(0, 10)).toBe(0);
  });
});

describe('Input validation helpers', () => {
  it('validates categories, sizes, and positive bounded quantities', () => {
    expect(isValidCategory('blanket')).toBe(true);
    expect(isValidCategory('toaster')).toBe(false);
    expect(isValidSize('XL')).toBe(true);
    expect(isValidSize('XXXL')).toBe(false);
    expect(isValidPositiveQty(1)).toBe(true);
    expect(isValidPositiveQty(MAX_BUNDLE_QTY)).toBe(true);
    expect(isValidPositiveQty(0)).toBe(false);
    expect(isValidPositiveQty(-5)).toBe(false);
    expect(isValidPositiveQty(2.5)).toBe(false);
    expect(isValidPositiveQty(MAX_BUNDLE_QTY + 1)).toBe(false);
  });
});
