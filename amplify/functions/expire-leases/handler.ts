import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  getBundle,
  getDocClient,
  getTableName,
  isLeaseExpired,
  transactReleaseClaim,
} from '../lib/dynamo';
import { isTransactionConditionFailure } from '../lib/errors';
import type { ClaimRecord } from '../lib/types';

export const handler = async (): Promise<{ expiredCount: number }> => {
  const ddb = getDocClient();
  const table = getTableName();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const res = await ddb.send(
    new QueryCommand({
      TableName: table,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK <= :cutoff',
      ExpressionAttributeValues: {
        ':pk': 'CLAIM#ACTIVE',
        ':cutoff': `${nowIso}~`,
      },
    }),
  );

  let expiredCount = 0;
  for (const claim of (res.Items ?? []) as ClaimRecord[]) {
    if (!isLeaseExpired(claim.leaseExpiresAt, nowMs)) {
      continue;
    }

    const bundle = await getBundle(ddb, table, claim.pointId, claim.bundleId);
    if (!bundle || bundle.status !== 'CLAIMED' || !bundle.claimedBy) {
      continue;
    }
    if (!isLeaseExpired(bundle.leaseExpiresAt, nowMs)) {
      continue;
    }

    try {
      await transactReleaseClaim({
        ddb,
        table,
        bundle,
        ownerUserId: bundle.claimedBy,
        actor: 'system:expireLeases',
        action: 'EXPIRE_LEASE',
        reason: 'Lease expired automatically',
        now: nowIso,
      });
      expiredCount += 1;
    } catch (err) {
      if (!isTransactionConditionFailure(err)) {
        console.error(
          JSON.stringify({
            level: 'error',
            action: 'expireLeases.error',
            bundleId: claim.bundleId,
            err: String(err),
          }),
        );
      }
    }
  }

  console.log(JSON.stringify({ level: 'info', action: 'expireLeases.done', expiredCount }));
  return { expiredCount };
};
