import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  findBundleById,
  getBundle,
  getDocClient,
  getTableName,
  keys,
  transactReleaseClaim,
} from '../lib/dynamo';
import { HttpError, isTransactionConditionFailure } from '../lib/errors';
import { handleError, parseJsonBody, requireAuth } from '../lib/http';
import { withIdempotency } from '../lib/idempotency';
import type { ClaimRecord } from '../lib/types';

interface ReleaseBody {
  pointId?: string;
  reason?: string;
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  const bundleId = event.pathParameters?.bundleId ?? event.pathParameters?.id;

  try {
    const auth = requireAuth(event);
    if (!bundleId) {
      throw new HttpError(400, 'MISSING_BUNDLE_ID', 'bundleId is required');
    }

    const body = parseJsonBody<ReleaseBody>(event);
    const ddb = getDocClient();
    const table = getTableName();

    return await withIdempotency(ddb, table, event, `release:${auth.userId}:${bundleId}`, async () => {
      let pointId = body.pointId ?? event.queryStringParameters?.pointId;
      if (!pointId) {
        const myClaim = await ddb.send(
          new GetCommand({ TableName: table, Key: keys.claim(auth.userId, bundleId) }),
        );
        pointId = (myClaim.Item as ClaimRecord | undefined)?.pointId;
      }

      const bundle = pointId
        ? await getBundle(ddb, table, pointId, bundleId)
        : await findBundleById(ddb, table, bundleId);

      if (!bundle) {
        throw new HttpError(404, 'BUNDLE_NOT_FOUND', `Bundle ${bundleId} not found`);
      }
      if (bundle.status !== 'CLAIMED' || !bundle.claimedBy) {
        throw new HttpError(409, 'NOT_CLAIMED', 'Bundle is not currently claimed');
      }

      const isOwner = bundle.claimedBy === auth.userId;
      if (!isOwner && !auth.isCoordinator) {
        throw new HttpError(403, 'FORBIDDEN', 'Only the claim owner or a coordinator can release this claim');
      }

      const now = new Date().toISOString();
      try {
        await transactReleaseClaim({
          ddb,
          table,
          bundle,
          ownerUserId: bundle.claimedBy,
          actor: auth.userId,
          action: isOwner ? 'RELEASE' : 'FORCE_RELEASE',
          reason: body.reason,
          now,
        });

        console.log(
          JSON.stringify({
            level: 'info',
            action: 'releaseClaim.success',
            requestId,
            bundleId,
            pointId: bundle.pointId,
            actor: auth.userId,
          }),
        );

        return {
          statusCode: 200,
          body: {
            bundleId: bundle.bundleId,
            pointId: bundle.pointId,
            status: 'AVAILABLE',
            version: bundle.version + 1,
          },
        };
      } catch (err) {
        if (isTransactionConditionFailure(err)) {
          throw new HttpError(409, 'RELEASE_CONFLICT', 'Bundle state changed before release could complete');
        }
        throw err;
      }
    });
  } catch (err) {
    return handleError(err, requestId);
  }
};
