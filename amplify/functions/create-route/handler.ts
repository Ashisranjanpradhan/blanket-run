import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import {
  buildEventItem,
  getBundle,
  getDocClient,
  getTableName,
  keys,
} from '../lib/dynamo';
import { HttpError } from '../lib/errors';
import { handleError, parseJsonBody, requireAuth } from '../lib/http';
import { withIdempotency } from '../lib/idempotency';
import {
  isValidCategory,
  isValidSize,
  type RouteRecord,
  type RouteStop,
  type Shelter,
  type ShelterNeed,
} from '../lib/types';

interface StopInput {
  bundleId: string;
  pointId: string;
  shelterId: string;
  category: string;
  size: string;
}

interface CreateRouteBody {
  stops?: StopInput[];
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;

  try {
    const auth = requireAuth(event);
    const body = parseJsonBody<CreateRouteBody>(event);
    const stopInputs = body.stops;

    if (!Array.isArray(stopInputs) || stopInputs.length === 0) {
      throw new HttpError(400, 'INVALID_STOPS', 'At least one stop is required to create a route');
    }

    const ddb = getDocClient();
    const table = getTableName();

    return await withIdempotency(ddb, table, event, `createRoute:${auth.userId}`, async () => {
      const stops: RouteStop[] = [];

      for (const input of stopInputs) {
        if (!input.bundleId || !input.pointId || !input.shelterId) {
          throw new HttpError(400, 'INVALID_STOP', 'Each stop requires bundleId, pointId, and shelterId');
        }
        if (!isValidCategory(input.category) || !isValidSize(input.size)) {
          throw new HttpError(400, 'INVALID_STOP_ITEM', 'Invalid category or size in route stop');
        }

        const [bundle, shelterRes, needRes] = await Promise.all([
          getBundle(ddb, table, input.pointId, input.bundleId),
          ddb.send(new GetCommand({ TableName: table, Key: keys.shelterMeta(input.shelterId) })),
          ddb.send(
            new GetCommand({
              TableName: table,
              Key: keys.need(input.shelterId, input.category, input.size),
            }),
          ),
        ]);

        if (!bundle || bundle.status !== 'CLAIMED' || bundle.claimedBy !== auth.userId) {
          throw new HttpError(
            409,
            'BUNDLE_NOT_CLAIMED_BY_YOU',
            `Bundle ${input.bundleId} is not actively claimed by you`,
          );
        }

        const shelter = shelterRes.Item as Shelter | undefined;
        const need = needRes.Item as ShelterNeed | undefined;
        if (!shelter || !need || need.openQty <= 0) {
          throw new HttpError(
            409,
            'NEED_NOT_OPEN',
            `No open need for ${input.category} (${input.size}) at shelter ${input.shelterId}`,
          );
        }

        stops.push({
          stopId: `stop-${randomUUID().slice(0, 8)}`,
          bundleId: bundle.bundleId,
          pointId: bundle.pointId,
          shelterId: shelter.shelterId,
          shelterName: shelter.name,
          category: input.category,
          size: input.size,
          qty: bundle.qty,
          expectedNeedVersion: need.version,
          expectedOpenQty: need.openQty,
          status: 'PENDING',
        });
      }

      const routeId = `rt-${randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();

      const routeItem: RouteRecord = {
        ...keys.route(routeId),
        entityType: 'ROUTE',
        routeId,
        volunteerId: auth.userId,
        status: 'ACTIVE',
        stops,
        createdAt: now,
        updatedAt: now,
      };

      const eventItem = buildEventItem({
        entityId: routeId,
        action: 'CREATE_ROUTE',
        actor: auth.userId,
        now,
        before: null,
        after: { routeId, stopCount: stops.length },
      });

      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: table, Item: routeItem } },
            {
              Put: {
                TableName: table,
                Item: {
                  ...keys.volunteerMeta(auth.userId),
                  entityType: 'VOLUNTEER',
                  userId: auth.userId,
                  displayName: auth.email ?? auth.userId,
                  activeRouteId: routeId,
                  updatedAt: now,
                },
              },
            },
            { Put: { TableName: table, Item: eventItem } },
          ],
        }),
      );

      console.log(
        JSON.stringify({
          level: 'info',
          action: 'createRoute.success',
          requestId,
          routeId,
          userId: auth.userId,
          stopCount: stops.length,
        }),
      );

      return { statusCode: 201, body: { route: routeItem } };
    });
  } catch (err) {
    return handleError(err, requestId);
  }
};
