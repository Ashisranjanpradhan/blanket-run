import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getDocClient, getTableName } from '../lib/dynamo';
import { ensure } from './store';

export async function reportPage(q: Record<string, string | undefined>) {
  const from = Number(q.from),
    to = Number(q.to);
  ensure(
    Number.isSafeInteger(from) &&
      from >= 0 &&
      Number.isSafeInteger(to) &&
      to >= from &&
      to <= 8640000000000000,
    'Invalid report interval.',
    400,
  );
  let cursor;
  if (q.cursor) {
    try {
      cursor = JSON.parse(Buffer.from(q.cursor, 'base64url').toString());
    } catch {
      ensure(false, 'Invalid cursor.', 400);
    }
    ensure(
      cursor?.GSI1PK === 'EVENT_LOG' &&
        typeof cursor.SK === 'string' &&
        typeof cursor.GSI1SK === 'string' &&
        typeof cursor.PK === 'string' &&
        cursor.PK.startsWith('EVENT#'),
      'Invalid cursor.',
      400,
    );
  }
  const page = await getDocClient().send(
    new QueryCommand({
      TableName: getTableName(),
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK BETWEEN :from AND :to',
      ExpressionAttributeValues: {
        ':pk': 'EVENT_LOG',
        ':from': new Date(from).toISOString(),
        ':to': new Date(to).toISOString() + '~',
      },
      Limit: 50,
      ExclusiveStartKey: cursor,
      ScanIndexForward: false,
    }),
  );
  return {
    events: page.Items ?? [],
    cursor: page.LastEvaluatedKey
      ? Buffer.from(JSON.stringify(page.LastEvaluatedKey)).toString('base64url')
      : undefined,
  };
}
