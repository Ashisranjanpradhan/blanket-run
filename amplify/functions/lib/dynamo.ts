import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type AuditEvent,
  type Bundle,
  type ClaimRecord,
  type CollectionPoint,
  DEFAULT_LEASE_MINUTES,
  type ItemCategory,
  type ItemCondition,
  type ItemSize,
  type RouteRecord,
  type RouteStop,
  type ShelterNeed,
} from './types';

let cachedDocClient: DynamoDBDocumentClient | null = null;

export function getDocClient(): DynamoDBDocumentClient {
  if (!cachedDocClient) {
    cachedDocClient = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }
  return cachedDocClient;
}

export function getTableName(): string {
  const table = process.env.TABLE_NAME;
  if (!table) {
    throw new Error('TABLE_NAME environment variable is not set');
  }
  return table;
}

export const keys = {
  pointMeta: (pointId: string) => ({ PK: `POINT#${pointId}`, SK: 'META' }),
  bundle: (pointId: string, bundleId: string) => ({
    PK: `POINT#${pointId}`,
    SK: `BUNDLE#${bundleId}`,
  }),
  shelterMeta: (shelterId: string) => ({ PK: `SHELTER#${shelterId}`, SK: 'META' }),
  need: (shelterId: string, category: ItemCategory, size: ItemSize) => ({
    PK: `SHELTER#${shelterId}`,
    SK: `NEED#${category}#${size}`,
  }),
  volunteerMeta: (userId: string) => ({ PK: `VOL#${userId}`, SK: 'META' }),
  claim: (userId: string, bundleId: string) => ({
    PK: `VOL#${userId}`,
    SK: `CLAIM#${bundleId}`,
  }),
  route: (routeId: string) => ({ PK: `ROUTE#${routeId}`, SK: 'META' }),
  event: (entityId: string, timestamp: string, action: string) => ({
    PK: `EVENT#${entityId}`,
    SK: `${timestamp}#${action}#${randomUUID().slice(0, 8)}`,
  }),
  idempotency: (key: string) => ({ PK: `IDEM#${key}`, SK: 'RESULT' }),
};

export function computeLeaseExpiresAt(
  leaseMinutes = Number(process.env.LEASE_MINUTES ?? DEFAULT_LEASE_MINUTES),
  nowMs = Date.now(),
): string {
  const minutes =
    Number.isFinite(leaseMinutes) && leaseMinutes > 0 ? leaseMinutes : DEFAULT_LEASE_MINUTES;
  return new Date(nowMs + minutes * 60_000).toISOString();
}

export function isLeaseExpired(leaseExpiresAt: string | undefined, nowMs = Date.now()): boolean {
  if (!leaseExpiresAt) return false;
  const parsed = Date.parse(leaseExpiresAt);
  if (Number.isNaN(parsed)) return false;
  return parsed <= nowMs;
}

export type NeedCompatibility =
  | { status: 'OK' }
  | { status: 'NEED_CLOSED'; reason: string }
  | { status: 'NEED_LOWERED'; reason: string; currentOpenQty: number; currentVersion: number };

export function evaluateStopDelivery(
  stop: Pick<RouteStop, 'expectedNeedVersion' | 'qty'>,
  currentNeed: Pick<ShelterNeed, 'openQty' | 'version'> | null,
): NeedCompatibility {
  if (!currentNeed || currentNeed.openQty <= 0) {
    return {
      status: 'NEED_CLOSED',
      reason: 'This shelter need has been closed or fulfilled.',
    };
  }
  if (currentNeed.version !== stop.expectedNeedVersion && currentNeed.openQty < stop.qty) {
    return {
      status: 'NEED_LOWERED',
      reason: `Shelter need changed since route creation (now needs ${currentNeed.openQty}, bundle has ${stop.qty}). Deliver anyway, or reroute these items?`,
      currentOpenQty: currentNeed.openQty,
      currentVersion: currentNeed.version,
    };
  }
  if (currentNeed.version !== stop.expectedNeedVersion) {
    return {
      status: 'NEED_LOWERED',
      reason: `Shelter need was updated (v${stop.expectedNeedVersion} -> v${currentNeed.version}, open qty ${currentNeed.openQty}). Deliver anyway, or reroute these items?`,
      currentOpenQty: currentNeed.openQty,
      currentVersion: currentNeed.version,
    };
  }
  return { status: 'OK' };
}

export function computeUpdatedNeedQty(openQty: number, deliveredQty: number): number {
  return Math.max(0, openQty - Math.max(0, deliveredQty));
}

export function buildEventItem(params: {
  entityId: string;
  action: string;
  actor: string;
  now: string;
  reason?: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}): AuditEvent {
  const { PK, SK } = keys.event(params.entityId, params.now, params.action);
  return {
    PK,
    SK,
    entityType: 'EVENT',
    entityId: params.entityId,
    action: params.action,
    actor: params.actor,
    reason: params.reason,
    before: params.before,
    after: params.after,
    createdAt: params.now,
    GSI1PK: 'EVENT_LOG',
    GSI1SK: `${params.now}#${params.entityId}`,
  };
}

export async function queryAll(
  ddb: DynamoDBDocumentClient,
  input: ConstructorParameters<typeof QueryCommand>[0],
) {
  const Items: NonNullable<import('@aws-sdk/lib-dynamodb').QueryCommandOutput['Items']> = [];
  let cursor: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand({ ...input, ExclusiveStartKey: cursor }));
    Items.push(...(page.Items ?? []));
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return { Items };
}

export async function getPoint(
  ddb: DynamoDBDocumentClient,
  table: string,
  pointId: string,
): Promise<CollectionPoint | null> {
  const res = await ddb.send(new GetCommand({ TableName: table, Key: keys.pointMeta(pointId) }));
  return (res.Item as CollectionPoint | undefined) ?? null;
}

export async function getBundle(
  ddb: DynamoDBDocumentClient,
  table: string,
  pointId: string,
  bundleId: string,
): Promise<Bundle | null> {
  const res = await ddb.send(new GetCommand({ TableName: table, Key: keys.bundle(pointId, bundleId) }));
  return (res.Item as Bundle | undefined) ?? null;
}

export async function findBundleById(
  ddb: DynamoDBDocumentClient,
  table: string,
  bundleId: string,
): Promise<Bundle | null> {
  // Query volunteer's claim or fall back across points using GSI1/points list
  const pointsRes = await ddb.send(
    new QueryCommand({
      TableName: table,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': 'POINT_LIST' },
    }),
  );
  for (const point of (pointsRes.Items ?? []) as CollectionPoint[]) {
    const bundle = await getBundle(ddb, table, point.pointId, bundleId);
    if (bundle) return bundle;
  }
  return null;
}

export async function transactClaimBundle(params: {
  ddb: DynamoDBDocumentClient;
  table: string;
  bundle: Bundle;
  userId: string;
  expectedVersion: number;
  leaseExpiresAt: string;
  now: string;
}): Promise<void> {
  const { ddb, table, bundle, userId, expectedVersion, leaseExpiresAt, now } = params;
  const claimItem: ClaimRecord = {
    ...keys.claim(userId, bundle.bundleId),
    entityType: 'CLAIM',
    bundleId: bundle.bundleId,
    pointId: bundle.pointId,
    volunteerId: userId,
    category: bundle.category,
    size: bundle.size,
    condition: bundle.condition,
    qty: bundle.qty,
    status: 'ACTIVE',
    leaseExpiresAt,
    createdAt: now,
    GSI1PK: 'CLAIM#ACTIVE',
    GSI1SK: `${leaseExpiresAt}#${bundle.bundleId}`,
  };

  const eventItem = buildEventItem({
    entityId: bundle.bundleId,
    action: 'CLAIM',
    actor: userId,
    now,
    before: { status: bundle.status, version: bundle.version },
    after: {
      status: 'CLAIMED',
      version: expectedVersion + 1,
      claimedBy: userId,
      leaseExpiresAt,
    },
  });

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: table,
            Key: keys.bundle(bundle.pointId, bundle.bundleId),
            ConditionExpression: '#status = :available AND #version = :expected',
            UpdateExpression:
              'SET #status = :claimed, claimedBy = :vol, leaseExpiresAt = :lease, updatedAt = :now, #version = #version + :one REMOVE GSI1PK, GSI1SK',
            ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
            ExpressionAttributeValues: {
              ':available': 'AVAILABLE',
              ':claimed': 'CLAIMED',
              ':vol': userId,
              ':lease': leaseExpiresAt,
              ':now': now,
              ':expected': expectedVersion,
              ':one': 1,
            },
          },
        },
        {
          Update: {
            TableName: table,
            Key: keys.pointMeta(bundle.pointId),
            ConditionExpression: 'attribute_exists(PK) AND availableCount >= :one',
            UpdateExpression: 'SET availableCount = availableCount - :one',
            ExpressionAttributeValues: { ':one': 1 },
          },
        },
        {
          Put: {
            TableName: table,
            Item: claimItem,
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        {
          Put: {
            TableName: table,
            Item: eventItem,
          },
        },
      ],
    }),
  );
}

export async function transactReleaseClaim(params: {
  ddb: DynamoDBDocumentClient;
  table: string;
  bundle: Bundle;
  ownerUserId: string;
  actor: string;
  action: 'RELEASE' | 'EXPIRE_LEASE' | 'FORCE_RELEASE' | 'REROUTE_RETURN';
  reason?: string;
  now: string;
  routeFlag?: {
    routeId: string;
    volunteerId: string;
    updatedStops: RouteStop[];
    routeStatus: 'ACTIVE' | 'COMPLETED';
  };
}): Promise<void> {
  const { ddb, table, bundle, ownerUserId, actor, action, reason, now, routeFlag } = params;
  const gsi1Sk = `${bundle.pointId}#${bundle.category}#${bundle.size}#${bundle.bundleId}`;

  const eventItem = buildEventItem({
    entityId: bundle.bundleId,
    action,
    actor,
    reason,
    now,
    before: {
      status: bundle.status,
      version: bundle.version,
      claimedBy: bundle.claimedBy ?? ownerUserId,
      leaseExpiresAt: bundle.leaseExpiresAt,
    },
    after: {
      status: 'AVAILABLE',
      version: bundle.version + 1,
    },
  });

  const transactItems: NonNullable<
    ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
  > = [
    {
      Update: {
        TableName: table,
        Key: keys.bundle(bundle.pointId, bundle.bundleId),
        ConditionExpression: '#status = :claimed AND claimedBy = :owner AND #version = :expected',
        UpdateExpression:
          'SET #status = :available, updatedAt = :now, #version = #version + :one, GSI1PK = :gsi1pk, GSI1SK = :gsi1sk REMOVE claimedBy, leaseExpiresAt',
        ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
        ExpressionAttributeValues: {
          ':claimed': 'CLAIMED',
          ':available': 'AVAILABLE',
          ':owner': ownerUserId,
          ':expected': bundle.version,
          ':now': now,
          ':one': 1,
          ':gsi1pk': 'STATUS#AVAILABLE',
          ':gsi1sk': gsi1Sk,
        },
      },
    },
    {
      Update: {
        TableName: table,
        Key: keys.pointMeta(bundle.pointId),
        ConditionExpression: 'attribute_exists(PK)',
        UpdateExpression: 'SET availableCount = availableCount + :one',
        ExpressionAttributeValues: { ':one': 1 },
      },
    },
    {
      Delete: {
        TableName: table,
        Key: keys.claim(ownerUserId, bundle.bundleId),
        ConditionExpression: 'attribute_exists(PK)',
      },
    },
    {
      Put: {
        TableName: table,
        Item: eventItem,
      },
    },
  ];

  if (routeFlag) {
    transactItems.push({
      Update: {
        TableName: table,
        Key: keys.route(routeFlag.routeId),
        ConditionExpression: 'attribute_exists(PK) AND volunteerId = :vol',
        UpdateExpression: 'SET stops = :stops, #status = :routeStatus, updatedAt = :now',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':vol': routeFlag.volunteerId,
          ':stops': routeFlag.updatedStops,
          ':routeStatus': routeFlag.routeStatus,
          ':now': now,
        },
      },
    });
  }

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: transactItems,
    }),
  );
}

export async function extendClaimLeaseTx(params: {
  ddb: DynamoDBDocumentClient;
  table: string;
  bundle: Bundle;
  userId: string;
  newLeaseExpiresAt: string;
  now: string;
}): Promise<void> {
  const { ddb, table, bundle, userId, newLeaseExpiresAt, now } = params;
  const eventItem = buildEventItem({
    entityId: bundle.bundleId,
    action: 'EXTEND_LEASE',
    actor: userId,
    now,
    before: { leaseExpiresAt: bundle.leaseExpiresAt, version: bundle.version },
    after: { leaseExpiresAt: newLeaseExpiresAt, version: bundle.version + 1 },
  });

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: table,
            Key: keys.bundle(bundle.pointId, bundle.bundleId),
            ConditionExpression: '#status = :claimed AND claimedBy = :vol AND #version = :expected',
            UpdateExpression:
              'SET leaseExpiresAt = :lease, updatedAt = :now, #version = #version + :one',
            ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
            ExpressionAttributeValues: {
              ':claimed': 'CLAIMED',
              ':vol': userId,
              ':expected': bundle.version,
              ':lease': newLeaseExpiresAt,
              ':now': now,
              ':one': 1,
            },
          },
        },
        {
          Update: {
            TableName: table,
            Key: keys.claim(userId, bundle.bundleId),
            ConditionExpression: 'attribute_exists(PK)',
            UpdateExpression: 'SET leaseExpiresAt = :lease, GSI1SK = :gsi1sk',
            ExpressionAttributeValues: {
              ':lease': newLeaseExpiresAt,
              ':gsi1sk': `${newLeaseExpiresAt}#${bundle.bundleId}`,
            },
          },
        },
        {
          Put: {
            TableName: table,
            Item: eventItem,
          },
        },
      ],
    }),
  );
}

export async function transactDeliverStop(params: {
  ddb: DynamoDBDocumentClient;
  table: string;
  bundle: Bundle;
  need: ShelterNeed;
  route: RouteRecord;
  updatedStops: RouteStop[];
  routeStatus: 'ACTIVE' | 'COMPLETED';
  userId: string;
  now: string;
}): Promise<void> {
  const { ddb, table, bundle, need, route, updatedStops, routeStatus, userId, now } = params;
  const newOpenQty = computeUpdatedNeedQty(need.openQty, bundle.qty);

  const eventItem = buildEventItem({
    entityId: bundle.bundleId,
    action: 'DELIVER',
    actor: userId,
    now,
    before: {
      bundleStatus: bundle.status,
      needOpenQty: need.openQty,
      needVersion: need.version,
    },
    after: {
      bundleStatus: 'DELIVERED',
      needOpenQty: newOpenQty,
      needVersion: need.version + 1,
      routeId: route.routeId,
    },
  });

  const needUpdateExpression =
    newOpenQty > 0
      ? 'SET openQty = :newQty, updatedAt = :now, #version = #version + :one'
      : 'SET openQty = :zero, updatedAt = :now, #version = #version + :one REMOVE GSI1PK, GSI1SK';

  const needValues: Record<string, unknown> = {
    ':expectedNeedVersion': need.version,
    ':now': now,
    ':one': 1,
    ...(newOpenQty > 0 ? { ':newQty': newOpenQty } : { ':zero': 0 }),
  };

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: table,
            Key: keys.bundle(bundle.pointId, bundle.bundleId),
            ConditionExpression: '#status = :claimed AND claimedBy = :vol',
            UpdateExpression:
              'SET #status = :delivered, updatedAt = :now, #version = #version + :one REMOVE leaseExpiresAt',
            ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
            ExpressionAttributeValues: {
              ':claimed': 'CLAIMED',
              ':delivered': 'DELIVERED',
              ':vol': userId,
              ':now': now,
              ':one': 1,
            },
          },
        },
        {
          Update: {
            TableName: table,
            Key: keys.need(need.shelterId, need.category, need.size),
            ConditionExpression: 'attribute_exists(PK) AND #version = :expectedNeedVersion',
            UpdateExpression: needUpdateExpression,
            ExpressionAttributeNames: { '#version': 'version' },
            ExpressionAttributeValues: needValues,
          },
        },
        {
          Update: {
            TableName: table,
            Key: keys.route(route.routeId),
            ConditionExpression: 'attribute_exists(PK) AND volunteerId = :vol',
            UpdateExpression: 'SET stops = :stops, #status = :routeStatus, updatedAt = :now',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':vol': userId,
              ':stops': updatedStops,
              ':routeStatus': routeStatus,
              ':now': now,
            },
          },
        },
        {
          Delete: {
            TableName: table,
            Key: keys.claim(userId, bundle.bundleId),
            ConditionExpression: 'attribute_exists(PK)',
          },
        },
        {
          Put: {
            TableName: table,
            Item: eventItem,
          },
        },
      ],
    }),
  );
}

export async function flagStopInRoute(params: {
  ddb: DynamoDBDocumentClient;
  table: string;
  route: RouteRecord;
  updatedStops: RouteStop[];
  routeStatus: 'ACTIVE' | 'COMPLETED';
  userId: string;
  now: string;
}): Promise<void> {
  const { ddb, table, route, updatedStops, routeStatus, userId, now } = params;
  await ddb.send(
    new UpdateCommand({
      TableName: table,
      Key: keys.route(route.routeId),
      ConditionExpression: 'attribute_exists(PK) AND volunteerId = :vol',
      UpdateExpression: 'SET stops = :stops, #status = :routeStatus, updatedAt = :now',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':vol': userId,
        ':stops': updatedStops,
        ':routeStatus': routeStatus,
        ':now': now,
      },
    }),
  );
}

export type { ItemCategory, ItemSize, ItemCondition };
