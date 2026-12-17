import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getDocClient, getTableName } from '../lib/dynamo';
import { getOptionalAuth, handleError, json } from '../lib/http';
import type { Shelter, ShelterNeed } from '../lib/types';

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const requestId = event.requestContext?.requestId;
  try {
    const ddb = getDocClient();
    const table = getTableName();
    const auth = getOptionalAuth(event);
    const shelterIdFilter = event.queryStringParameters?.shelterId;

    const [needsRes, sheltersRes] = await Promise.all([
      ddb.send(
        new QueryCommand({
          TableName: table,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: { ':pk': 'SHELTER_OPEN' },
        }),
      ),
      ddb.send(
        new QueryCommand({
          TableName: table,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: { ':pk': 'SHELTER_LIST' },
        }),
      ),
    ]);

    const shelters = ((sheltersRes.Items ?? []) as Shelter[]).map((s) => ({
      shelterId: s.shelterId,
      name: s.name,
      address: s.address,
      lat: s.lat,
      lng: s.lng,
      hours: s.hours,
      // Security & Privacy rule: shelter contact details visible only to signed-in volunteers
      contact: auth ? s.contact : undefined,
    }));

    const shelterById = new Map(shelters.map((s) => [s.shelterId, s]));

    let needs = ((needsRes.Items ?? []) as ShelterNeed[]).map((n) => ({
      shelterId: n.shelterId,
      shelterName: n.shelterName || shelterById.get(n.shelterId)?.name || n.shelterId,
      category: n.category,
      size: n.size,
      openQty: n.openQty,
      urgency: n.urgency,
      version: n.version,
      updatedAt: n.updatedAt,
    }));

    if (shelterIdFilter) {
      needs = needs.filter((n) => n.shelterId === shelterIdFilter);
    }

    return json(200, { needs, shelters });
  } catch (err) {
    return handleError(err, requestId);
  }
};
