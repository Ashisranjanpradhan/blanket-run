import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Workspace, Need, Assignment } from '../../amplify/functions/operations/model';

// Always create a fresh loopback server on an ephemeral port. Never target an existing API.
process.env.PORT = '0';
delete process.env.LEASE_MINUTES;
delete process.env.REQUIRE_HANDOVER_CODE;
delete process.env.SAM_MODEL_ID;
const { server } = await import('../../scripts/local-server');
if (!server.listening) await once(server, 'listening');
const addr = server.address();
assert(addr && typeof addr !== 'string');
const base = 'http://127.0.0.1:' + addr.port;
const tokens = new Map<string, string>();
async function call(
  path: string,
  user = '',
  body?: unknown,
  status = 200,
  key: string = crypto.randomUUID(),
) {
  const r = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
      ...(user ? { Authorization: 'Bearer ' + tokens.get(user) } : {}),
    },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (status) assert.equal(r.status, status, path + ' ' + JSON.stringify(result).slice(0, 350));
  return { ...result, http: r.status };
}
const coord = 'coordinator',
  v = 'volunteer1',
  v2 = 'volunteer2',
  sh = 'shelter',
  pt = 'pt-north-hall',
  rail = 'sh-railway',
  bus = 'sh-bus-stand';
before(async () => {
  for (const user of [coord, v, v2, sh, 'admin']) {
    const { token } = await call('/_local/auth/signin', '', {
      email: user + '@local.test',
      password: user === 'admin' ? 'admin1234' : user.replace(/[12]/, '') + '123',
    });
    tokens.set(user, token);
  }
});
beforeEach(async () => {
  await call('/_local/reset', '', {});
});
after(() => {
  server.closeAllConnections();
  server.close();
});
const ws = (user = coord): Promise<Workspace> => call('/workspace', user);
const op = (name: string, user: string, body: object, status = 200, key?: string) =>
  call('/actions/' + name, user, body, status, key);
const item = { category: 'blanket', size: 'ONE_SIZE' };
const donation = {
  ...item,
  pointId: pt,
  received: 100,
  accepted: 100,
  bundleSize: 10,
  condition: 'good',
};
async function need(s = rail) {
  return (await ws()).requests.find((n) => n.shelterId === s && n.category === 'blanket')!;
}
const edit = (n: Need, quantity: number, user = sh, status = 200) =>
  op('request', user, { ...n, requestedQty: quantity }, status);
async function choice(id = 'bnd-001', s = rail) {
  const b = (await ws()).stock.find((b) => b.bundleId === id)!;
  return {
    bundleId: id,
    pointId: b.pointId,
    bundleVersion: b.version,
    shelterId: s,
    needVersion: (await need(s)).version,
  };
}
async function run(id: string) {
  const a = (await ws()).runs.find((r) => r.id === id);
  assert(a);
  return a;
}
const reserve = async (user = v, id = 'bnd-001') => op('reserve', user, await choice(id));
async function step(name: string, user: string, a: { id: string }, extra: object = {}, status = 200) {
  const x = await run(a.id);
  return op(
    name,
    user,
    { id: a.id, version: x.version, needVersion: (await need(x.shelterId))?.version, ...extra },
    status,
  );
}
async function finish(a: Assignment, user: string, qty: number, receiver: string) {
  if ((await run(a.id)).status === 'RESERVED') await step('pickup', user, a);
  await step('handover', user, a);
  await step('receipt', receiver, a, { qty });
  assert.equal((await run(a.id)).status, 'COMPLETED');
}
async function reconcile() {
  const w = await ws();
  for (const p of w.points)
    assert.equal(
      p.availableCount,
      w.stock.filter((b) => b.pointId === p.pointId && b.status === 'AVAILABLE').length,
    );
  for (const n of w.requests) {
    const linked = w.runs.filter(
      (a) =>
        a.shelterId === n.shelterId &&
        a.category === n.category &&
        a.size === n.size &&
        ['RESERVED', 'IN_TRANSIT', 'AWAITING_RECEIPT'].includes(a.status),
    );
    assert.equal(
      n.reservedQty ?? 0,
      linked.reduce((v, r) => v + r.qty, 0),
    );
    assert(n.openQty >= 0);
  }
  for (const p of w.people)
    assert.equal(
      p.load,
      w.runs
        .filter(
          (a) =>
            a.volunteerId === p.userId &&
            ['RESERVED', 'IN_TRANSIT', 'AWAITING_RECEIPT', 'RETURN_PENDING'].includes(a.status),
        )
        .reduce((v, r) => v + r.qty, 0),
    );
}
test('E01 • 100 donations, demand 30 → 15, redirect 10, split 5, reconcile 75 + 25', async () => {
  const receipt = await op('donation', coord, donation);
  const [x, y, z] = receipt.bundleIds;
  assert.equal(receipt.bundleIds.length, 10);
  const first = await reserve(v, x),
    second = await reserve(v2, y);
  assert.equal((await need()).reservedQty, 20);
  await step('pickup', v, first);
  assert.equal((await edit(await need(), 15)).overcommitted, true);
  await step('handover', v, first, {}, 409);
  await step('reroute', v2, second, { shelterId: bus, needVersion: (await need(bus)).version });
  await finish(first, v, 10, sh);
  await finish(second, v2, 10, coord);
  const { childId } = await op('split', coord, { bundleId: z, version: 1, pointId: pt, qty: 5 });
  await finish(await reserve(v, childId), v, 5, sh);
  assert.equal((await need()).openQty, 0);
  assert.equal((await need(bus)).openQty, 14);
  const lots = (await ws()).stock.filter((b) => b.donationId === receipt.donationId);
  const sum = (state: string) => lots.filter((b) => b.status === state).reduce((v, b) => v + b.qty, 0);
  assert.equal(sum('AVAILABLE'), 75);
  assert.equal(sum('DELIVERED'), 25);
  await reconcile();
});
test('E02 • 50 competing reservations, two users', async () => {
  const input = await choice();
  const results = await Promise.all(
    Array.from({ length: 50 }, (_, i) => op('reserve', i % 2 ? v : v2, input, 0)),
  );
  assert.equal(results.filter((x) => x.http === 200).length, 1);
  assert.equal(results.filter((x) => x.http === 409).length, 49);
  assert.equal((await need()).reservedQty, 10);
  await reconcile();
});
test('E03 • same-key race and payload mismatch', async () => {
  const r = await Promise.all([1, 2, 3].map(() => op('donation', coord, donation, 200, 'same')));
  assert.equal(new Set(r.map((x) => x.donationId)).size, 1);
  await op('donation', coord, { ...donation, accepted: 90 }, 409, 'same');
  assert.equal(
    (await call('/reports?from=0&to=' + Date.now(), coord)).events.filter(
      (e: { action: string }) => e.action === 'DONATION',
    ).length,
    1,
  );
  await reconcile();
});
test('E04 • capacity, mismatch, competing demand and stale update', async () => {
  const n = await need();
  await edit(n, 10);
  await edit(n, 25, sh, 409);
  const [one, two] = await Promise.all([choice(), choice('bnd-002')]);
  const res = await Promise.all([op('reserve', v, one, 0), op('reserve', v2, two, 0)]);
  assert.deepEqual(res.map((r) => r.http).sort(), [200, 409]);
  await op('reserve', v, { ...one, bundleId: 'bnd-003' }, 404);
  await reconcile();
});
test('E05 • expiry releases only uncollected stock', async () => {
  const first = await reserve();
  await step('pickup', v, first);
  const second = await reserve(v2, 'bnd-002');
  const r = await call('/_local/expire-leases', '', { forceExpireAll: true });
  assert.equal(r.expiredCount, 1);
  assert.equal((await run(first.id)).status, 'IN_TRANSIT');
  assert.equal((await run(second.id)).status, 'EXPIRED');
  await step('cancel', coord, first, { reason: 'late' }, 409);
  await reconcile();
});
test('E06 • partial acceptance and physical return inspection', async () => {
  const a = await reserve();
  await step('pickup', v, a);
  await step('handover', v, a);
  await step('receipt', sh, a, { qty: 6, reason: 'Four items not needed' });
  assert.equal((await run(a.id)).qty, 4);
  assert.equal((await need()).openQty, 24);
  assert.equal((await ws()).points.find((p) => p.pointId === pt)?.availableCount, 6);
  await step('restock', v, a, { damaged: 1, reason: 'checked' }, 403);
  await step('restock', coord, a, { damaged: 1, reason: 'one torn' });
  assert.equal((await ws()).stock.find((b) => b.bundleId === a.bundleId)?.qty, 3);
  await reconcile();
});
test('E07 • authorization, cross-shelter checks, private assignments', async () => {
  await call('/workspace', '', undefined, 401);
  await op('donation', v, donation, 403);
  await edit(await need(bus), 10, sh, 403);
  const a = await reserve();
  await step('pickup', v2, a, {}, 403);
  await step('receipt', v, a, { qty: 10 }, 403);
  assert.equal((await ws(v2)).runs.length, 0);
  assert.equal((await ws(v)).people.length, 0);
  assert((await call('/needs')).shelters.every((s: { contact?: string }) => !s.contact));
  await op('access', coord, { userId: 'vol-2', version: 1, role: 'coordinator' }, 403);
  await op('access', 'admin', { userId: 'vol-2', version: 1, role: 'volunteer', suspended: true });
  await call('/workspace', v2, undefined, 403);
  await reconcile();
});
test('E08 • offer decline, accept, extend, force release', async () => {
  const body = { ...(await choice()), volunteerId: 'vol-2' };
  const offer = await op('offer', coord, body);
  assert.equal((await need()).reservedQty ?? 0, 0);
  await step('accept', v, offer, {}, 403);
  await step('decline', v2, offer);
  const a = await op('offer', coord, body);
  await step('accept', v2, a);
  await step('extend', v2, a);
  await step('cancel', coord, a, {}, 400);
  await step('cancel', coord, a, { reason: 'Volunteer unavailable' });
  assert.equal((await need()).reservedQty, 0);
  await reconcile();
});
test('E09 • concurrent independent deliveries persist, duplicate receipts rejected', async () => {
  const a = await reserve(),
    b = await op('reserve', v, await choice('bnd-002', bus));
  await Promise.all([a, b].map((x) => step('pickup', v, x)));
  await Promise.all([a, b].map((x) => step('handover', v, x)));
  assert((await ws()).runs.every((r) => r.status === 'AWAITING_RECEIPT'));
  await step('receipt', sh, a, { qty: 10 });
  await step('receipt', sh, a, { qty: 10 }, 409);
  await step('receipt', coord, b, { qty: 8 });
  assert((await ws()).runs.every((r) => r.status === 'COMPLETED'));
  await reconcile();
});
test('E10 • closed destination, issue, return and reopen', async () => {
  const a = await reserve();
  await step('pickup', v, a);
  await op('request', sh, { ...(await need()), closed: true });
  await step('handover', v, a, {}, 409);
  await step('issue', v, a, { reason: 'Closed' });
  await step('resolve', coord, a, { reason: 'Return authorized' });
  await step('return', v, a, { reason: 'Closed' });
  await step('restock', coord, a, { reason: 'Good' });
  await op('request', sh, { ...(await need()), closed: false, requestedQty: 20 });
  assert.equal((await need()).openQty, 20);
  await reconcile();
});
test('E11 • donation validation, remainders and corrections', async () => {
  await op('donation', coord, { ...donation, accepted: 101 }, 400);
  const { bundleIds, rejected } = await op('donation', coord, { ...donation, accepted: 95 });
  assert.equal(rejected, 5);
  const body = { pointId: pt, bundleId: bundleIds.at(-1), version: 1, qty: 5 };
  await op('split', coord, body, 400);
  await op('adjust', coord, body, 400);
  await op('adjust', coord, { ...body, reason: 'Wet' });
  await reconcile();
});
test('E12 • expiry before sweeper, capacity and stale request version', async () => {
  const p = (await ws(v2)).me;
  await op('profile', v2, { ...p, capacity: 4 });
  await op('reserve', v2, await choice(), 409);
  await edit(await need(), 4);
  await op('reserve', v, await choice(), 409);
  await edit(await need(), 30);
  process.env.LEASE_MINUTES = '0.001';
  try {
    const a = await reserve();
    await new Promise((r) => setTimeout(r, 100));
    await step('extend', v, a, {}, 409);
    await step('pickup', v, a, {}, 409);
    await call('/_local/expire-leases', '', {});
    await reconcile();
  } finally {
    delete process.env.LEASE_MINUTES;
  }
});
test('E13 • register new locations, publish a request and match it', async () => {
  const location = { name: 'North', address: 'Sample road', lat: 28.62, lng: 77.21, hours: 'All day' };
  const { id: pointId } = await op('point', coord, { ...location, leaseMinutes: 25 });
  const { id: shelterId } = await op('shelter', coord, {
    ...location,
    name: 'South',
    contact: 'Reception',
  });
  await op('point', coord, { ...location, lat: 180 }, 400);
  const request = {
    shelterId,
    version: 0,
    ...item,
    requestedQty: 8,
    urgency: 'CRITICAL',
    partial: false,
    minCondition: 'good',
  };
  await op('request', coord, request);
  await op('request', coord, request, 409);
  const { bundleIds } = await op('donation', coord, {
    ...donation,
    pointId,
    accepted: 13,
    bundleSize: 8,
  });
  const body = { bundleId: bundleIds[0], pointId, bundleVersion: 1, shelterId, needVersion: 1 };
  await op('reserve', v, { ...body, bundleId: bundleIds[1] }, 409);
  const accepted = await op('reserve', v, body);
  assert(Math.abs(Date.parse(accepted.leaseExpiresAt) - Date.now() - 25 * 60000) < 3000);
  assert.equal((await ws(v)).shelters.find((s) => s.shelterId === shelterId)?.contact, 'Reception');
  await reconcile();
});
test('E14 • role changes, suspension and audit access on protected reads', async () => {
  const access = { userId: 'vol-2', role: 'shelter', shelterId: bus, version: 1 };
  await op('access', 'admin', access);
  assert((await ws(v2)).requests.every((n) => n.shelterId === bus));
  await edit(await need(rail), 2, v2, 403);
  await edit(await need(bus), 9, v2);
  await op('access', 'admin', { ...access, version: 2, suspended: true });
  for (const path of [
    '/workspace',
    '/events',
    '/shelters/needs',
    '/me/points/pt-north-hall/bundles',
    '/me/route',
  ])
    await call(path, v2, undefined, 403);
  await op('profile', v2, {}, 403);
});
test('E15 • offer expiry, notification read marker, stale action and request alerts', async () => {
  const offered = await op('offer', coord, { ...(await choice()), volunteerId: 'vol-2' });
  await call('/_local/expire-leases', '', { forceExpireAll: true });
  await step('accept', v2, offered, {}, 409);
  const a = await reserve();
  await step('extend', v, a);
  await op('cancel', v, { id: a.id, version: a.version }, 409);
  await edit(await need(), 4);
  const messages = (await ws(v)).notifications;
  assert(messages.some((n) => n.message.includes('4 outstanding')));
  const { at } = await op('read', v, {});
  assert.equal((await ws(v)).me.readAt, at);
  await reconcile();
});
test('E16 • race cancel vs pickup, missing key and retired writes', async () => {
  const input = await choice();
  await op('reserve', v, input, 400, '');
  await call('/routes', v, { stops: [input] }, 404);
  const a = await reserve();
  const body = { id: a.id, version: a.version, needVersion: (await need()).version };
  const results = await Promise.all(['pickup', 'cancel'].map((action) => op(action, v, body, 0)));
  assert.deepEqual(results.map((r) => r.http).sort(), [200, 409]);
  await reconcile();
});
test('E17 • over 50 audit events, compatibility reads, no legacy double reservation', async () => {
  for (let i = 0; i < 26; i++) {
    const version = (await choice()).bundleVersion;
    const r = await call('/bundles/bnd-001/claim', v, { pointId: pt, version });
    assert.equal((await call('/me/route', v)).claims[0].id, r.id);
    await call('/claims/bnd-001/release', v, { pointId: pt });
  }
  const url = '/reports?from=0&to=' + Date.now();
  await call(url, v, undefined, 403);
  const first = await call(url, coord);
  assert.equal(first.events.length, 50);
  assert(first.cursor);
  const second = await call(url + '&cursor=' + first.cursor, coord);
  const events: Workspace['events'] = [...first.events, ...second.events];
  assert.equal(events.filter((e) => e.action === 'RESERVE').length, 26);
  assert.equal(events.filter((e) => e.action === 'CANCEL').length, 26);
  assert.equal((await call('/events', v2)).events.length, 0);
  await reconcile();
});
test('E18 • code-gated custody, attempts, rotation and stage isolation', async () => {
  process.env.REQUIRE_HANDOVER_CODE = 'true';
  try {
    const a = await reserve();
    await step('code', v, a, {}, 403);
    await step('code', sh, a, {}, 403);
    await step('pickup', v, a, {}, 409);
    const original = await step('code', coord, a);
    for (let i = 0; i < 5; i++) await step('pickup', v, a, { code: '000000' }, 400);
    await step('pickup', v, a, { code: original.code }, 409);
    const issued = await step('code', coord, a);
    assert(!JSON.stringify(await ws(v)).includes('"code":'));
    await step('pickup', v, a, { code: issued.code });
    await step('handover', v, a, { code: issued.code }, 409);
    const delivery = await step('code', sh, a);
    await step('handover', v, a, { code: delivery.code });
    await step('receipt', sh, a, { qty: 10 });
    await reconcile();
  } finally {
    delete process.env.REQUIRE_HANDOVER_CODE;
  }
});
