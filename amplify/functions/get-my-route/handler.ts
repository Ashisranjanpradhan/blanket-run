import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { evaluateStopDelivery, getBundle, getDocClient, getTableName, keys } from '../lib/dynamo';
import { handleError, json, requireAuth } from '../lib/http';
import type { ClaimRecord, RouteRecord, ShelterNeed } from '../lib/types';

interface VolunteerMeta {
  activeRouteId?: string;
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  try {
    const auth = requireAuth(event);
    const ddb = getDocClient();
    const table = getTableName();

    const [volRes, claimsRes] = await Promise.all([
      ddb.send(new GetCommand({ TableName: table, Key: keys.volunteerMeta(auth.userId) })),
      ddb.send(
        new QueryCommand({
          TableName: table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': `VOL#${auth.userId}`,
            ':prefix': 'CLAIM#',
          },
        }),
      ),
    ]);

    const claims = (claimsRes.Items ?? []) as ClaimRecord[];
    const activeRouteId = (volRes.Item as VolunteerMeta | undefined)?.activeRouteId;

    if (!activeRouteId) {
      return json(200, { route: null, claims });
    }

    const routeRes = await ddb.send(new GetCommand({ TableName: table, Key: keys.route(activeRouteId) }));
    const route = routeRes.Item as RouteRecord | undefined;
    if (!route) {
      return json(200, { route: null, claims });
    }

    const enrichedStops = await Promise.all(
      route.stops.map(async (stop) => {
        if (stop.status !== 'PENDING') {
          return stop;
        }
        const [bundle, needRes] = await Promise.all([
          getBundle(ddb, table, stop.pointId, stop.bundleId),
          ddb.send(
            new GetCommand({
              TableName: table,
              Key: keys.need(stop.shelterId, stop.category, stop.size),
            }),
          ),
        ]);

        if (!bundle || bundle.status !== 'CLAIMED' || bundle.claimedBy !== auth.userId) {
          return {
            ...stop,
            liveWarning: 'Bundle lease expired or was released back to the collection point.',
            liveStatus: 'BUNDLE_LOST',
          };
        }

        const need = (needRes.Item as ShelterNeed | undefined) ?? null;
        const compat = evaluateStopDelivery(stop, need);
        if (compat.status === 'NEED_CLOSED') {
          return { ...stop, liveWarning: compat.reason, liveStatus: 'NEED_CLOSED' };
        }
        if (compat.status === 'NEED_LOWERED') {
          return {
            ...stop,
            liveWarning: compat.reason,
            liveStatus: 'NEED_CHANGED',
            currentOpenQty: compat.currentOpenQty,
            currentNeedVersion: compat.currentVersion,
          };
        }

        return { ...stop, liveStatus: 'READY' };
      }),
    );

    return json(200, {
      route: { ...route, stops: enrichedStops },
      claims,
    });
  } catch (err) {
    return handleError(err, requestId);
  }
};
