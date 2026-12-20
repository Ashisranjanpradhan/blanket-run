import assert from 'node:assert/strict';
import type { Workspace } from '../../amplify/functions/operations/model';
import { compatible } from '../../amplify/functions/operations/model';

// This test only mutates the explicitly selected synthetic lot. Use dedicated test accounts.
const { STAGING_API, POINT_ID, BUNDLE_ID, SHELTER_ID, AUTH_TOKEN, SECOND_AUTH_TOKEN } = process.env;
assert(
  STAGING_API && POINT_ID && BUNDLE_ID && SHELTER_ID && AUTH_TOKEN && SECOND_AUTH_TOKEN,
  'Missing staging settings. See docs/INTEGRATIONS.md.',
);
const base = new URL(STAGING_API);
assert(
  base.protocol === 'https:' && process.env.STAGING_CONFIRM === base.host,
  'Select and confirm the HTTPS staging host.',
);
const users = [AUTH_TOKEN, SECOND_AUTH_TOKEN];
async function request(user: number, url: string, body?: object) {
  const res = await fetch(STAGING_API!.replace(/\/$/, '') + url, {
    redirect: 'error',
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + users[user],
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, data: await res.json(), user };
}
async function load(user: number): Promise<Workspace> {
  const res = await request(user, '/workspace');
  assert.equal(res.status, 200);
  return res.data;
}
const [initial, other] = await Promise.all([load(0), load(1)]);
assert.notEqual(initial.me.userId, other.me.userId);
const lot = initial.stock.find(
  (b) => b.pointId === POINT_ID && b.bundleId === BUNDLE_ID && b.status === 'AVAILABLE',
);
assert(lot, 'Choose an available synthetic bundle');
const need = initial.requests.find((n) => n.shelterId === SHELTER_ID && compatible(lot, n, Date.now()));
assert(need, 'Choose a compatible staging request');
for (const w of [initial, other])
  assert(w.me.role === 'volunteer' && w.me.available && w.me.capacity - w.me.load >= lot.qty);
const input = {
  pointId: POINT_ID,
  bundleId: BUNDLE_ID,
  shelterId: SHELTER_ID,
  bundleVersion: lot.version,
  needVersion: need.version,
};
const attempts = await Promise.allSettled(
  Array.from({ length: 50 }, (_, i) => request(i % 2, '/actions/reserve', input)),
);
const responses = attempts.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
const winners = responses.filter((r) => r.status === 200);
const conflicts = responses.filter((r) => r.status === 409);
console.log(
  JSON.stringify({
    success: winners.length,
    conflict: conflicts.length,
    other: 50 - winners.length - conflicts.length,
  }),
);
try {
  assert.equal(winners.length, 1);
  const state = await load(winners[0].user);
  const assignment = state.runs.find((a) => a.id === winners[0].data.id);
  assert.equal(assignment?.status, 'RESERVED');
  assert.equal(assignment?.volunteerId, state.me.userId);
  assert.equal(
    state.requests.find((n) => n.PK === need.PK && n.SK === need.SK)?.reservedQty,
    (need.reservedQty ?? 0) + lot.qty,
  );
  assert.equal(conflicts.length, 49);
} finally {
  for (const { user, data } of winners) {
    const result = await request(user, '/actions/cancel', { id: data.id, version: data.version });
    assert.equal(result.status, 200, 'Inspect the selected synthetic reservation. Cleanup failed.');
  }
}
const restored = await load(0);
assert(restored.stock.some((b) => b.bundleId === BUNDLE_ID && b.status === 'AVAILABLE'));
assert.equal(
  restored.requests.find((n) => n.PK === need.PK && n.SK === need.SK)?.reservedQty,
  need.reservedQty ?? 0,
);
console.log('Staging reservation race and restoration passed.');
