import assert from 'node:assert/strict';

const apiUrl = process.env.API_URL?.replace(/\/+$/, '');
const pointId = process.env.POINT_ID ?? 'pt-north-hall';
const authToken = process.env.AUTH_TOKEN;
const rounds = Number(process.env.ROUNDS ?? 3);

if (!apiUrl || !authToken) {
  console.error(
    'Usage: API_URL=<url> AUTH_TOKEN=<cognito_id_token> [POINT_ID=<pointId>] [ROUNDS=3] npx tsx tests/concurrency/counter.test.ts',
  );
  process.exit(1);
}

interface BundleState {
  bundleId: string;
  pointId: string;
  status: 'AVAILABLE' | 'CLAIMED' | 'DELIVERED';
  version: number;
}

interface BundlesResponse {
  point: { pointId: string; availableCount: number };
  bundles: BundleState[];
}

async function fetchBundles(): Promise<BundlesResponse> {
  const res = await fetch(`${apiUrl}/points/${encodeURIComponent(pointId)}/bundles`);
  assert.equal(res.status, 200, `Expected 200 listing bundles, got ${res.status}`);
  return (await res.json()) as BundlesResponse;
}

async function claimBundle(bundle: BundleState, tag: string): Promise<number> {
  const res = await fetch(`${apiUrl}/bundles/${encodeURIComponent(bundle.bundleId)}/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
      'Idempotency-Key': `counter-claim-${tag}-${bundle.bundleId}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    },
    body: JSON.stringify({ pointId, version: bundle.version }),
  });
  return res.status;
}

async function releaseBundle(bundleId: string, tag: string): Promise<number> {
  const res = await fetch(`${apiUrl}/claims/${encodeURIComponent(bundleId)}/release`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
      'Idempotency-Key': `counter-release-${tag}-${bundleId}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    },
    body: JSON.stringify({ pointId, reason: 'Counter consistency test' }),
  });
  return res.status;
}

function assertCounterMatches(label: string, snapshot: BundlesResponse): void {
  const actualAvailable = snapshot.bundles.filter((b) => b.status === 'AVAILABLE').length;
  console.log(
    `[${label}] point.availableCount=${snapshot.point.availableCount}, counted AVAILABLE=${actualAvailable}`,
  );
  assert.equal(
    snapshot.point.availableCount,
    actualAvailable,
    `Counter mismatch at ${label}: stored ${snapshot.point.availableCount} !== counted ${actualAvailable}`,
  );
}

async function runCounterTest(): Promise<void> {
  const initial = await fetchBundles();
  assertCounterMatches('initial', initial);

  const targets = initial.bundles.filter((b) => b.status === 'AVAILABLE').slice(0, 4);
  if (targets.length === 0) {
    throw new Error(`No AVAILABLE bundles found at ${pointId}. Re-seed first.`);
  }

  for (let round = 1; round <= rounds; round += 1) {
    const snapshot = await fetchBundles();
    const available = snapshot.bundles.filter((b) => b.bundleId && targets.some((t) => t.bundleId === b.bundleId) && b.status === 'AVAILABLE');

    // Race two claims per available bundle in parallel, then release winners in parallel
    const claimResults = await Promise.all(
      available.flatMap((bundle) => [
        claimBundle(bundle, `r${round}a`).then((status) => ({ bundleId: bundle.bundleId, status })),
        claimBundle(bundle, `r${round}b`).then((status) => ({ bundleId: bundle.bundleId, status })),
      ]),
    );

    const winners = [...new Set(claimResults.filter((r) => r.status === 200).map((r) => r.bundleId))];
    const conflicts = claimResults.filter((r) => r.status === 409).length;
    console.log(`[round ${round}] claims won=${winners.length}, conflicts=${conflicts}`);

    const mid = await fetchBundles();
    assertCounterMatches(`round ${round} post-claim`, mid);

    const releaseResults = await Promise.all(
      winners.map((bundleId) => releaseBundle(bundleId, `r${round}`)),
    );
    const released = releaseResults.filter((s) => s === 200).length;
    console.log(`[round ${round}] releases succeeded=${released}`);

    const postRelease = await fetchBundles();
    assertCounterMatches(`round ${round} post-release`, postRelease);
  }

  console.log('PASS: Point availableCount matches AVAILABLE bundles after mixed parallel claims/releases.');
}

await runCounterTest();
