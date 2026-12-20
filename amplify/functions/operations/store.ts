import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { getDocClient, getTableName, keys, buildEventItem, queryAll } from '../lib/dynamo';
import { HttpError, isTransactionConditionFailure } from '../lib/errors';
import { randomUUID } from 'node:crypto';

export type Key = { PK: string; SK: string };
export const key = (PK: string, SK: string): Key => ({ PK, SK });
export type Stored<T> = T & Key & { version?: number };
export async function get<T>(Key: Key) {
  const res = await getDocClient().send(
    new GetCommand({ TableName: getTableName(), Key, ConsistentRead: true }),
  );
  return res.Item as Stored<T> | undefined;
}
export async function rows<T>(pk: string, prefix = '', index = false) {
  const field = index ? 'GSI1' : '';
  const data = await queryAll(getDocClient(), {
    TableName: getTableName(),
    IndexName: index ? 'GSI1' : undefined,
    ConsistentRead: !index,
    KeyConditionExpression:
      field + 'PK = :pk' + (prefix ? ' AND begins_with(' + field + 'SK, :prefix)' : ''),
    ExpressionAttributeValues: { ':pk': pk, ...(prefix ? { ':prefix': prefix } : {}) },
  });
  return data.Items as T[];
}
export function ensure(test: unknown, message: string, status = 409): asserts test {
  if (!test)
    throw new HttpError(
      status,
      status === 403
        ? 'FORBIDDEN'
        : status === 400
          ? 'INVALID_INPUT'
          : status === 404
            ? 'NOT_FOUND'
            : 'CONFLICT',
      message,
    );
}
export const allow = (ok: unknown) => ensure(ok, 'You do not have permission for this operation.', 403);
export type Result = Record<string, unknown>;
type Saved = { fingerprint: string; result: Result; ttl: number };
type Writes = NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>;
export class Transaction {
  writes: Writes = [];
  now = new Date().toISOString();
  constructor(
    readonly userId: string,
    readonly action: string,
  ) {}
  insert<T extends object>(item: T & Key) {
    this.writes.push({
      Put: { TableName: getTableName(), Item: item, ConditionExpression: 'attribute_not_exists(PK)' },
    });
  }
  // Compare the version read from the base table. Legacy point records start without a version.
  save<T extends object>(before: Stored<T> | undefined, item: T & Key) {
    const version = (before?.version ?? 0) + 1;
    const next = { ...item, version, updatedAt: this.now };
    const count =
      'availableCount' in (before ?? {})
        ? (before as unknown as { availableCount: number }).availableCount
        : undefined;
    const match =
      before?.version === undefined ? 'attribute_exists(PK) AND attribute_not_exists(#v)' : '#v = :v';
    if (!before) this.insert(next);
    else
      this.writes.push({
        Put: {
          TableName: getTableName(),
          Item: next,
          ConditionExpression: match + (count !== undefined ? ' AND availableCount = :count' : ''),
          ExpressionAttributeNames: { '#v': 'version' },
          ExpressionAttributeValues:
            before.version === undefined && count === undefined
              ? undefined
              : {
                  ...(before.version !== undefined ? { ':v': before.version } : {}),
                  ...(count !== undefined ? { ':count': count } : {}),
                },
        },
      });
    return next;
  }
  notify(target: string, message: string) {
    const id = randomUUID();
    this.insert({
      ...key('INBOX#' + target, this.now + '#' + id),
      at: this.now,
      id,
      message,
      ttl: Math.floor(Date.now() / 1000) + 90 * 86400,
    });
  }
  audit(id: string, before: Result | null, after: Result, reason?: string) {
    this.insert(
      buildEventItem({
        entityId: id,
        actor: this.userId,
        action: this.action.toUpperCase(),
        now: this.now,
        before,
        after,
        reason,
      }),
    );
  }
  guard(record: Key & { version?: number }) {
    const { PK, SK, version } = record;
    if (this.writes.some((w) => w.Put?.Item?.PK === PK && w.Put?.Item?.SK === SK)) return;
    this.writes.push({
      ConditionCheck: {
        TableName: getTableName(),
        Key: { PK, SK },
        ConditionExpression: '#v = :v',
        ExpressionAttributeNames: { '#v': 'version' },
        ExpressionAttributeValues: { ':v': version },
      },
    });
  }
  async commit() {
    ensure(
      this.writes.length <= 100,
      'Operation too large. Divide the intake into smaller receipts.',
      400,
    );
    await getDocClient().send(new TransactWriteCommand({ TransactItems: this.writes }));
  }
}
export async function execute(
  user: string,
  action: string,
  id: string,
  fingerprint: string,
  work: (tx: Transaction) => Promise<Result>,
) {
  ensure(id.length > 0 && id.length <= 160, 'A valid Idempotency-Key is required.', 400);
  const item = keys.idempotency('ops:' + user + ':' + id);
  const replay = async () => {
    const saved = await get<Saved>(item);
    if (!saved) return;
    ensure(
      saved.fingerprint === fingerprint,
      'This retry key is already used for a different operation.',
    );
    return saved.result;
  };
  const prior = await replay();
  if (prior) return prior;
  try {
    const tx = new Transaction(user, action);
    const result = await work(tx);
    tx.insert({ ...item, fingerprint, result, ttl: Math.floor(Date.now() / 1000) + 86400 });
    await tx.commit();
    return result;
  } catch (e) {
    const raced = await replay();
    if (raced) return raced;
    if (
      isTransactionConditionFailure(e) ||
      (e instanceof Error &&
        e.name === 'TransactionCanceledException' &&
        (e as { CancellationReasons?: { Code: string }[] }).CancellationReasons?.some(
          (r) => r.Code === 'TransactionConflict',
        ))
    )
      throw new HttpError(
        409,
        'CONFLICT',
        'Another update was saved first. Review the refreshed details and try again.',
      );
    throw e;
  }
}
