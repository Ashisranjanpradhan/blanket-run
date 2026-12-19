import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getDocClient, getPoint, getTableName } from '../lib/dynamo';
import { HttpError } from '../lib/errors';
import { getOptionalAuth, handleError, json } from '../lib/http';
import { isValidCategory, isValidSize, type Bundle } from '../lib/types';

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  try {
    const pointId = event.pathParameters?.id;
    if (!pointId) {
      throw new HttpError(400, 'MISSING_POINT_ID', 'Point ID is required');
    }

    const category = event.queryStringParameters?.category;
    const size = event.queryStringParameters?.size;
    if (category && !isValidCategory(category)) {
      throw new HttpError(400, 'INVALID_CATEGORY', `Unsupported category: ${category}`);
    }
    if (size && !isValidSize(size)) {
      throw new HttpError(400, 'INVALID_SIZE', `Unsupported size: ${size}`);
    }

    const ddb = getDocClient();
    const table = getTableName();
    const auth = getOptionalAuth(event);

    const [point, bundlesRes] = await Promise.all([
      getPoint(ddb, table, pointId),
      ddb.send(
        new QueryCommand({
          TableName: table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :skPrefix)',
          ExpressionAttributeValues: {
            ':pk': `POINT#${pointId}`,
            ':skPrefix': 'BUNDLE#',
          },
        }),
      ),
    ]);

    if (!point) {
      throw new HttpError(404, 'POINT_NOT_FOUND', `Collection point ${pointId} not found`);
    }

    let bundles = (bundlesRes.Items ?? []) as Bundle[];
    if (category) {
      bundles = bundles.filter((b) => b.category === category);
    }
    if (size) {
      bundles = bundles.filter((b) => b.size === size);
    }

    const sanitized = bundles.map((b) => ({
      bundleId: b.bundleId,
      pointId: b.pointId,
      category: b.category,
      size: b.size,
      condition: b.condition,
      qty: b.qty,
      status: b.status,
      version: b.version,
      leaseExpiresAt: b.leaseExpiresAt,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      isClaimedByMe: Boolean(auth && b.claimedBy === auth.userId),
      claimedBy: auth?.isCoordinator ? b.claimedBy : undefined,
    }));

    return json(200, {
      point: {
        pointId: point.pointId,
        name: point.name,
        address: point.address,
        hours: point.hours,
        leaseMinutes: point.leaseMinutes,
        availableCount: point.availableCount,
      },
      bundles: sanitized,
    });
  } catch (err) {
    return handleError(err, requestId);
  }
};
