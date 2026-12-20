import { randomInt } from 'node:crypto';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { getDocClient, getTableName } from '../lib/dynamo';
import { ensure, key, get, Transaction } from './store';
import type { Assignment } from './model';

type Challenge = { code: string; ttl: number; attempts: number; issuer: string };
export async function verify(tx: Transaction, run: Assignment, code: unknown) {
  const id = key('CHECK#' + run.id, run.status + '#' + run.version);
  const current = await get<Challenge>(id);
  const now = Math.floor(Date.now() / 1000);
  if (tx.action === 'code') {
    const next = {
      ...id,
      issuer: tx.userId,
      code: String(randomInt(100000, 1000000)),
      ttl: now + 300,
      attempts: 0,
    };
    tx.save(current, next);
    tx.audit(run.id, null, { stage: run.status, expiresAt: next.ttl });
    return { code: next.code, expiresAt: next.ttl };
  }
  ensure(
    current && current.ttl > now && current.attempts < 5 && current.issuer !== tx.userId,
    'Request a fresh confirmation code.',
  );
  if (current.code !== code) {
    await getDocClient().send(
      new UpdateCommand({
        TableName: getTableName(),
        Key: id,
        ConditionExpression: '#v = :v',
        UpdateExpression: 'SET attempts = attempts + :one, #v = #v + :one',
        ExpressionAttributeNames: { '#v': 'version' },
        ExpressionAttributeValues: { ':v': current.version, ':one': 1 },
      }),
    );
    ensure(false, 'Incorrect confirmation code.', 400);
  }
  tx.guard(current);
  // The successful transition increments the assignment version and invalidates this challenge.
}
