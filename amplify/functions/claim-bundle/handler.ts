import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import {
  computeLeaseExpiresAt,
  getBundle,
  getDocClient,
  getPoint,
  getTableName,
  transactClaimBundle,
} from '../lib/dynamo';
import { HttpError, isTransactionConditionFailure } from '../lib/errors';
import { handleError, parseJsonBody, requireAuth } from '../lib/http';
import { withIdempotency } from '../lib/idempotency';

interface ClaimBody {
  pointId?: string;
  version?: number;
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  const bundleId = event.pathParameters?.id;

  try {
    const auth = requireAuth(event);
    if (!bundleId) {
      throw new HttpError(400, 'MISSING_BUNDLE_ID', 'Bundle ID is required');
    }

    const body = parseJsonBody<ClaimBody>(event);
    const pointId = body.pointId ?? event.queryStringParameters?.pointId;
    const rawVersion = body.version ?? event.queryStringParameters?.version;
    const expectedVersion = rawVersion !== undefined ? Number(rawVersion) : 1;

    if (!pointId) {
      throw new HttpError(400, 'MISSING_POINT_ID', 'pointId is required to claim a bundle');
    }
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
      throw new HttpError(400, 'INVALID_VERSION', 'version must be a non-negative integer');
    }

    const ddb = getDocClient();
    const table = getTableName();

    return await withIdempotency(ddb, table, event, `claim:${auth.userId}:${bundleId}`, async () => {
      const [point, bundle] = await Promise.all([
        getPoint(ddb, table, pointId),
        getBundle(ddb, table, pointId, bundleId),
      ]);

      if (!point || !bundle) {
        throw new HttpError(404, 'BUNDLE_NOT_FOUND', `Bundle ${bundleId} at point ${pointId} not found`);
      }

      if (bundle.status !== 'AVAILABLE' || bundle.version !== expectedVersion) {
        console.log(
          JSON.stringify({
            level: 'info',
            action: 'claimBundle.conflict',
            requestId,
            bundleId,
            pointId,
            currentStatus: bundle.status,
            currentVersion: bundle.version,
          }),
        );
        return {
          statusCode: 409,
          body: {
            error: 'Just taken',
            code: 'ALREADY_CLAIMED',
            bundle: {
              bundleId: bundle.bundleId,
              pointId: bundle.pointId,
              status: bundle.status,
              version: bundle.version,
              leaseExpiresAt: bundle.leaseExpiresAt,
            },
          },
        };
      }

      const now = new Date().toISOString();
      const leaseMinutes = Number(process.env.LEASE_MINUTES ?? point.leaseMinutes ?? 45);
      const leaseExpiresAt = computeLeaseExpiresAt(leaseMinutes);

      try {
        await transactClaimBundle({
          ddb,
          table,
          bundle,
          userId: auth.userId,
          expectedVersion,
          leaseExpiresAt,
          now,
        });

        console.log(
          JSON.stringify({
            level: 'info',
            action: 'claimBundle.success',
            requestId,
            bundleId,
            pointId,
            userId: auth.userId,
            leaseExpiresAt,
          }),
        );

        return {
          statusCode: 200,
          body: {
            bundleId: bundle.bundleId,
            pointId: bundle.pointId,
            status: 'CLAIMED',
            version: expectedVersion + 1,
            leaseExpiresAt,
          },
        };
      } catch (err) {
        if (isTransactionConditionFailure(err)) {
          const latest = await getBundle(ddb, table, pointId, bundleId);
          console.log(
            JSON.stringify({
              level: 'info',
              action: 'claimBundle.raceConflict',
              requestId,
              bundleId,
              pointId,
            }),
          );
          return {
            statusCode: 409,
            body: {
              error: 'Just taken',
              code: 'ALREADY_CLAIMED',
              bundle: latest
                ? {
                    bundleId: latest.bundleId,
                    pointId: latest.pointId,
                    status: latest.status,
                    version: latest.version,
                    leaseExpiresAt: latest.leaseExpiresAt,
                  }
                : null,
            },
          };
        }
        throw err;
      }
    });
  } catch (err) {
    return handleError(err, requestId);
  }
};
