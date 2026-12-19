import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getDocClient, getTableName } from '../lib/dynamo';
import { handleError, json, requireAuth } from '../lib/http';
import type { AuditEvent } from '../lib/types';

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  try {
    const auth = requireAuth(event);
    const ddb = getDocClient();
    const table = getTableName();
    const limit = Math.min(100, Math.max(1, Number(event.queryStringParameters?.limit ?? 40)));

    const res = await ddb.send(
      new QueryCommand({
        TableName: table,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :pk',
        ExpressionAttributeValues: { ':pk': 'EVENT_LOG' },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );

    const events = ((res.Items ?? []) as AuditEvent[])
      .filter((e) => auth.isCoordinator || e.actor === auth.userId || e.actor === 'system:expireLeases')
      .map((e) => ({
        entityId: e.entityId,
        action: e.action,
        actor: e.actor,
        reason: e.reason,
        before: e.before,
        after: e.after,
        createdAt: e.createdAt,
      }));

    return json(200, { events });
  } catch (err) {
    return handleError(err, requestId);
  }
};
