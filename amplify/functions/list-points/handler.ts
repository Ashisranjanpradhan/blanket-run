import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getDocClient, getTableName } from '../lib/dynamo';
import { handleError, json } from '../lib/http';
import type { CollectionPoint } from '../lib/types';

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  try {
    const ddb = getDocClient();
    const table = getTableName();
    const res = await ddb.send(
      new QueryCommand({
        TableName: table,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :pk',
        ExpressionAttributeValues: { ':pk': 'POINT_LIST' },
      }),
    );

    const points = ((res.Items ?? []) as CollectionPoint[]).map((p) => ({
      pointId: p.pointId,
      name: p.name,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
      hours: p.hours,
      leaseMinutes: p.leaseMinutes,
      availableCount: p.availableCount,
    }));

    return json(200, { points });
  } catch (err) {
    return handleError(err, requestId);
  }
};
