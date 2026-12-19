import assert from 'node:assert/strict';

const apiUrl = process.env.API_URL?.replace(/\/+$/, '');
const pointId = process.env.POINT_ID ?? 'pt-north-hall';
const bundleId = process.env.BUNDLE_ID ?? 'bnd-001';
const authToken = process.env.AUTH_TOKEN;
const expectedVersion = Number(process.env.BUNDLE_VERSION ?? 1);
const concurrency = Number(process.env.CONCURRENCY ?? 50);

if (!apiUrl || !authToken) {
  console.error(
    'Usage: API_URL=<url> AUTH_TOKEN=<cognito_id_token> POINT_ID=<pointId> BUNDLE_ID=<bundleId> npx tsx tests/concurrency/race.test.ts',
  );
  process.exit(1);
}

interface ClaimAttemptResult {
  index: number;
  status: number;
  body: unknown;
}

async function attemptClaim(index: number): Promise<ClaimAttemptResult> {
  const response = await fetch(`${apiUrl}/bundles/${encodeURIComponent(bundleId)}/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
      'Idempotency-Key': `race-${Date.now()}-${index}-${Math.random().toString(36).slice(2)}`,
    },
    body: JSON.stringify({ pointId, version: expectedVersion }),
  });

  const body = await response.json().catch(() => ({}));
  return { index, status: response.status, body };
}

async function runRaceTest(): Promise<void> {
  console.log(`Firing ${concurrency} parallel claims against ${apiUrl} for ${pointId}/${bundleId} (v${expectedVersion})...`);
  const results = await Promise.all(
    Array.from({ length: concurrency }, (_, i) => attemptClaim(i)),
  );

  const counts = new Map<number, number>();
  for (const r of results) {
    counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  }

  const okCount = counts.get(200) ?? 0;
  const conflictCount = counts.get(409) ?? 0;
  console.log(`200: ${okCount}, 409: ${conflictCount}`);

  for (const [status, count] of counts.entries()) {
    if (status !== 200 && status !== 409) {
      console.error(`Unexpected HTTP status ${status} (${count} times)`);
    }
  }

  assert.equal(okCount, 1, `Expected exactly 1 winning 200 claim, got ${okCount}`);
  assert.equal(
    conflictCount,
    concurrency - 1,
    `Expected ${concurrency - 1} conflict 409 responses, got ${conflictCount}`,
  );
  console.log('PASS: Zero double claims under parallel contention.');
}

await runRaceTest();
