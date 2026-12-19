import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  computeLeaseExpiresAt,
  extendClaimLeaseTx,
  getBundle,
  getDocClient,
  getPoint,
  getTableName,
  keys,
} from '../lib/dynamo';
import { HttpError, isTransactionConditionFailure } from '../lib/errors';
import { handleError, parseJsonBody, requireAuth } from '../lib/http';
import { withIdempotency } from '../lib/idempotency';
import type { ClaimRecord } from '../lib/types';

interface ExtendBody {
  pointId?: string;
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  const bundleId = event.pathParameters?.bundleId ?? event.pathParameters?.id;

  try {
    const auth = requireAuth(event);
    if (!bundleId) {
      throw new HttpError(400, 'MISSING_BUNDLE_ID', 'bundleId is required');
    }

    const body = parseJsonBody<ExtendBody>(event);
    const ddb = getDocClient();
    const table = getTableName();

    return await withIdempotency(ddb, table, event, `extend:${auth.userId}:${bundleId}`, async () => {
      let pointId = body.pointId ?? event.queryStringParameters?.pointId;
      if (!pointId) {
        const claimRes = await ddb.send(
          new GetCommand({ TableName: table, Key: keys.claim(auth.userId, bundleId) }),
        );
        pointId = (claimRes.Item as ClaimRecord | undefined)?.pointId;
      }

      if (!pointId) {
        throw new HttpError(404, 'CLAIM_NOT_FOUND', `Active claim for bundle ${bundleId} not found`);
      }

      const [point, bundle] = await Promise.all([
        getPoint(ddb, table, pointId),
        getBundle(ddb, table, pointId, bundleId),
      ]);

      if (!bundle) {
        throw new HttpError(404, 'BUNDLE_NOT_FOUND', `Bundle ${bundleId} not found`);
      }
      if (bundle.status !== 'CLAIMED' || bundle.claimedBy !== auth.userId) {
        throw new HttpError(403, 'FORBIDDEN', 'Only the active claim owner can extend the lease');
      }

      const leaseMinutes = Number(process.env.LEASE_MINUTES ?? point?.leaseMinutes ?? 45);
      const newLeaseExpiresAt = computeLeaseExpiresAt(leaseMinutes);
      const now = new Date().toISOString();

      try {
        await extendClaimLeaseTx({
          ddb,
          table,
          bundle,
          userId: auth.userId,
          newLeaseExpiresAt,
          now,
        });

        console.log(
          JSON.stringify({
            level: 'info',
            action: 'extendLease.success',
            requestId,
            bundleId,
            pointId,
            newLeaseExpiresAt,
          }),
        );

        return {
          statusCode: 200,
          body: {
            bundleId: bundle.bundleId,
            pointId: bundle.pointId,
            leaseExpiresAt: newLeaseExpiresAt,
            version: bundle.version + 1,
          },
        };
      } catch (err) {
        if (isTransactionConditionFailure(err)) {
          throw new HttpError(409, 'EXTEND_CONFLICT', 'Claim changed before lease could be extended');
        }
        throw err;
      }
    });
  } catch (err) {
    return handleError(err, requestId);
  }
};
