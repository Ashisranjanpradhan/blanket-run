import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  evaluateStopDelivery,
  flagStopInRoute,
  getBundle,
  getDocClient,
  getTableName,
  keys,
  transactDeliverStop,
  transactReleaseClaim,
} from '../lib/dynamo';
import { HttpError, isTransactionConditionFailure } from '../lib/errors';
import { handleError, parseJsonBody, requireAuth } from '../lib/http';
import { withIdempotency } from '../lib/idempotency';
import type { RouteRecord, ShelterNeed } from '../lib/types';

interface DeliverBody {
  action?: 'deliver' | 'deliver_anyway' | 'reroute';
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  const routeId = event.pathParameters?.id;
  const stopId = event.pathParameters?.stopId;

  try {
    const auth = requireAuth(event);
    if (!routeId || !stopId) {
      throw new HttpError(400, 'MISSING_PARAMS', 'Route ID and stop ID are required');
    }

    const body = parseJsonBody<DeliverBody>(event);
    const ddb = getDocClient();
    const table = getTableName();

    return await withIdempotency(
      ddb,
      table,
      event,
      `deliver:${auth.userId}:${routeId}:${stopId}:${body.action ?? 'deliver'}`,
      async () => {
        const routeRes = await ddb.send(new GetCommand({ TableName: table, Key: keys.route(routeId) }));
        const route = routeRes.Item as RouteRecord | undefined;
        if (!route) {
          throw new HttpError(404, 'ROUTE_NOT_FOUND', `Route ${routeId} not found`);
        }
        if (route.volunteerId !== auth.userId) {
          throw new HttpError(403, 'FORBIDDEN', 'You do not own this route');
        }

        const stopIdx = route.stops.findIndex((s) => s.stopId === stopId);
        if (stopIdx === -1) {
          throw new HttpError(404, 'STOP_NOT_FOUND', `Stop ${stopId} not found on route ${routeId}`);
        }
        const stop = route.stops[stopIdx];
        if (stop.status !== 'PENDING') {
          return {
            statusCode: 200,
            body: { status: stop.status, stop, route },
          };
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

        const now = new Date().toISOString();
        const computeRouteStatus = (stops: RouteRecord['stops']) =>
          stops.every((s) => s.status !== 'PENDING') ? 'COMPLETED' : 'ACTIVE';

        // Case 1: Bundle lease expired or was released/taken
        if (!bundle || bundle.status !== 'CLAIMED' || bundle.claimedBy !== auth.userId) {
          const warning = 'Bundle lease expired or was released back to the collection point.';
          const updatedStops = route.stops.map((s) =>
            s.stopId === stopId ? { ...s, status: 'FLAGGED' as const, warning } : s,
          );
          await flagStopInRoute({
            ddb,
            table,
            route,
            updatedStops,
            routeStatus: computeRouteStatus(updatedStops),
            userId: auth.userId,
            now,
          });
          return {
            statusCode: 200,
            body: { status: 'BUNDLE_LOST', warning, stops: updatedStops },
          };
        }

        const currentNeed = (needRes.Item as ShelterNeed | undefined) ?? null;
        const compatibility = evaluateStopDelivery(stop, currentNeed);

        // Case 2: Need closed or deleted -> atomically flag stop and return items to pool
        if (compatibility.status === 'NEED_CLOSED') {
          const updatedStops = route.stops.map((s) =>
            s.stopId === stopId ? { ...s, status: 'FLAGGED' as const, warning: compatibility.reason } : s,
          );
          try {
            await transactReleaseClaim({
              ddb,
              table,
              bundle,
              ownerUserId: auth.userId,
              actor: auth.userId,
              action: 'REROUTE_RETURN',
              reason: compatibility.reason,
              now,
              routeFlag: {
                routeId: route.routeId,
                volunteerId: auth.userId,
                updatedStops,
                routeStatus: computeRouteStatus(updatedStops),
              },
            });
          } catch (err) {
            if (isTransactionConditionFailure(err)) {
              throw new HttpError(
                409,
                'DELIVERY_CONFLICT',
                'Bundle or route state changed while returning items; please retry',
              );
            }
            throw err;
          }
          return {
            statusCode: 200,
            body: { status: 'NEED_CLOSED', warning: compatibility.reason, stops: updatedStops },
          };
        }

        // Case 3: Need changed/lowered -> prompt user or reroute if requested
        if (compatibility.status === 'NEED_LOWERED') {
          if (body.action === 'reroute') {
            const warning = 'Items returned to the pool so you can reroute them.';
            const updatedStops = route.stops.map((s) =>
              s.stopId === stopId ? { ...s, status: 'FLAGGED' as const, warning } : s,
            );
            try {
              await transactReleaseClaim({
                ddb,
                table,
                bundle,
                ownerUserId: auth.userId,
                actor: auth.userId,
                action: 'REROUTE_RETURN',
                reason: compatibility.reason,
                now,
                routeFlag: {
                  routeId: route.routeId,
                  volunteerId: auth.userId,
                  updatedStops,
                  routeStatus: computeRouteStatus(updatedStops),
                },
              });
            } catch (err) {
              if (isTransactionConditionFailure(err)) {
                throw new HttpError(
                  409,
                  'DELIVERY_CONFLICT',
                  'Bundle or route state changed while rerouting items; please retry',
                );
              }
              throw err;
            }
            return {
              statusCode: 200,
              body: { status: 'REROUTED', warning, stops: updatedStops },
            };
          }

          if (body.action !== 'deliver_anyway') {
            return {
              statusCode: 200,
              body: {
                status: 'NEED_CHANGED',
                warning: compatibility.reason,
                currentOpenQty: compatibility.currentOpenQty,
                currentVersion: compatibility.currentVersion,
                expectedNeedVersion: stop.expectedNeedVersion,
              },
            };
          }
        }

        if (!currentNeed) {
          throw new HttpError(409, 'NEED_NOT_FOUND', 'Shelter need no longer exists');
        }

        const updatedStops = route.stops.map((s) =>
          s.stopId === stopId
            ? { ...s, status: 'DELIVERED' as const, deliveredAt: now, warning: undefined }
            : s,
        );
        const routeStatus = computeRouteStatus(updatedStops);

        try {
          await transactDeliverStop({
            ddb,
            table,
            bundle,
            need: currentNeed,
            route,
            updatedStops,
            routeStatus,
            userId: auth.userId,
            now,
          });

          console.log(
            JSON.stringify({
              level: 'info',
              action: 'deliverStop.success',
              requestId,
              routeId,
              stopId,
              bundleId: bundle.bundleId,
            }),
          );

          return {
            statusCode: 200,
            body: { status: 'DELIVERED', routeStatus, stops: updatedStops },
          };
        } catch (err) {
          if (isTransactionConditionFailure(err)) {
            throw new HttpError(
              409,
              'DELIVERY_CONFLICT',
              'Need or bundle state changed during delivery; please retry',
            );
          }
          throw err;
        }
      },
    );
  } catch (err) {
    return handleError(err, requestId);
  }
};
