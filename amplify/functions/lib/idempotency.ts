import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { type DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { keys } from './dynamo';
import { getHeader, json } from './http';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

export interface StoredIdempotencyResult {
  PK: string;
  SK: string;
  statusCode: number;
  body: unknown;
  ttl: number;
}

export async function withIdempotency(
  ddb: DynamoDBDocumentClient,
  table: string,
  event: APIGatewayProxyEventV2,
  scope: string,
  execute: () => Promise<{ statusCode: number; body: unknown }>,
): Promise<APIGatewayProxyResultV2> {
  const rawKey = getHeader(event, 'Idempotency-Key');
  if (!rawKey) {
    const result = await execute();
    return json(result.statusCode, result.body);
  }

  const scopedKey = `${scope}:${rawKey}`;
  const existing = await ddb.send(
    new GetCommand({
      TableName: table,
      Key: keys.idempotency(scopedKey),
    }),
  );

  if (existing.Item) {
    const item = existing.Item as StoredIdempotencyResult;
    return json(item.statusCode, item.body);
  }

  const result = await execute();
  if (result.statusCode < 500) {
    const ttl = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SECONDS;
    try {
      await ddb.send(
        new PutCommand({
          TableName: table,
          Item: {
            ...keys.idempotency(scopedKey),
            entityType: 'IDEMPOTENCY',
            statusCode: result.statusCode,
            body: result.body,
            ttl,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
    } catch {
      // If a concurrent request stored the same key first, return its stored result.
      const raced = await ddb.send(
        new GetCommand({ TableName: table, Key: keys.idempotency(scopedKey) }),
      );
      if (raced.Item) {
        const item = raced.Item as StoredIdempotencyResult;
        return json(item.statusCode, item.body);
      }
    }
  }

  return json(result.statusCode, result.body);
}
