import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { keys } from '../amplify/functions/lib/dynamo';
import {
  URGENCY_RANK,
  type Bundle,
  type CollectionPoint,
  type ItemCategory,
  type ItemCondition,
  type ItemSize,
  type Shelter,
  type ShelterNeed,
  type UrgencyLevel,
} from '../amplify/functions/lib/types';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return undefined;
}

const tableName = getArg('--table') ?? process.env.TABLE_NAME;
if (!tableName) {
  console.error('Usage: npx tsx seed/seed.ts --table <TABLE_NAME> [--bump-need <shelterId> <category> <size> <newOpenQty>]');
  process.exit(1);
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const now = new Date().toISOString();

const pointsSeed: Array<Omit<CollectionPoint, 'PK' | 'SK' | 'entityType' | 'availableCount'> & { GSI1PK: string; GSI1SK: string }> = [
  {
    pointId: 'pt-north-hall',
    name: 'St. Jude Community Hall',
    address: '14 Station Road, North District',
    lat: 28.644,
    lng: 77.216,
    hours: '08:00 - 20:00',
    leaseMinutes: 45,
    GSI1PK: 'POINT_LIST',
    GSI1SK: 'pt-north-hall',
  },
  {
    pointId: 'pt-east-depot',
    name: 'East Bay Warehouse #4',
    address: '82 Industrial Link, East Zone',
    lat: 28.631,
    lng: 77.278,
    hours: '09:00 - 21:00',
    leaseMinutes: 45,
    GSI1PK: 'POINT_LIST',
    GSI1SK: 'pt-east-depot',
  },
  {
    pointId: 'pt-central-hub',
    name: 'Civic Center Drop Point',
    address: '5 Market Square, Central',
    lat: 28.613,
    lng: 77.229,
    hours: '07:00 - 22:00',
    leaseMinutes: 45,
    GSI1PK: 'POINT_LIST',
    GSI1SK: 'pt-central-hub',
  },
];

const bundleSpecs: Array<[string, string, ItemCategory, ItemSize, ItemCondition, number]> = [
  ['bnd-001', 'pt-north-hall', 'blanket', 'ONE_SIZE', 'new', 10],
  ['bnd-002', 'pt-north-hall', 'blanket', 'ONE_SIZE', 'good', 8],
  ['bnd-003', 'pt-north-hall', 'jacket', 'L', 'good', 6],
  ['bnd-004', 'pt-north-hall', 'jacket', 'M', 'good', 8],
  ['bnd-005', 'pt-north-hall', 'jacket', 'CHILD', 'new', 10],
  ['bnd-006', 'pt-north-hall', 'sleeping_bag', 'ONE_SIZE', 'good', 5],
  ['bnd-007', 'pt-north-hall', 'thermal_wear', 'M', 'new', 12],
  ['bnd-008', 'pt-east-depot', 'blanket', 'ONE_SIZE', 'good', 15],
  ['bnd-009', 'pt-east-depot', 'blanket', 'ONE_SIZE', 'fair', 10],
  ['bnd-010', 'pt-east-depot', 'jacket', 'XL', 'good', 6],
  ['bnd-011', 'pt-east-depot', 'jacket', 'L', 'new', 8],
  ['bnd-012', 'pt-east-depot', 'sleeping_bag', 'ONE_SIZE', 'new', 6],
  ['bnd-013', 'pt-east-depot', 'thermal_wear', 'CHILD', 'new', 14],
  ['bnd-014', 'pt-east-depot', 'thermal_wear', 'L', 'good', 10],
  ['bnd-015', 'pt-central-hub', 'blanket', 'ONE_SIZE', 'new', 12],
  ['bnd-016', 'pt-central-hub', 'blanket', 'ONE_SIZE', 'good', 10],
  ['bnd-017', 'pt-central-hub', 'jacket', 'S', 'good', 7],
  ['bnd-018', 'pt-central-hub', 'jacket', 'M', 'new', 9],
  ['bnd-019', 'pt-central-hub', 'sleeping_bag', 'ONE_SIZE', 'good', 4],
  ['bnd-020', 'pt-central-hub', 'thermal_wear', 'XL', 'good', 8],
];

const sheltersSeed: Array<Omit<Shelter, 'PK' | 'SK' | 'entityType'> & { GSI1PK: string; GSI1SK: string }> = [
  {
    shelterId: 'sh-railway',
    name: 'Old Railway Night Shelter',
    address: 'Platform 1 Annex, West End',
    lat: 28.641,
    lng: 77.219,
    contact: 'Night Warden +91-98000-11101',
    hours: '24/7',
    GSI1PK: 'SHELTER_LIST',
    GSI1SK: 'sh-railway',
  },
  {
    shelterId: 'sh-riverbank',
    name: 'Riverbank Family Refuge',
    address: '22 Yamuna Ghat Lane',
    lat: 28.628,
    lng: 77.251,
    contact: 'Coordinator Meera +91-98000-22202',
    hours: '17:00 - 09:00',
    GSI1PK: 'SHELTER_LIST',
    GSI1SK: 'sh-riverbank',
  },
  {
    shelterId: 'sh-bus-stand',
    name: 'Interstate Bus Terminal Care',
    address: 'Gate 3 Concourse',
    lat: 28.667,
    lng: 77.228,
    contact: 'Desk Lead Arjun +91-98000-33303',
    hours: '24/7',
    GSI1PK: 'SHELTER_LIST',
    GSI1SK: 'sh-bus-stand',
  },
  {
    shelterId: 'sh-hospital-gate',
    name: 'General Hospital Attendant Shelter',
    address: '41 Medical Enclave',
    lat: 28.567,
    lng: 77.21,
    contact: 'Duty Officer Kavita +91-98000-44404',
    hours: '18:00 - 08:00',
    GSI1PK: 'SHELTER_LIST',
    GSI1SK: 'sh-hospital-gate',
  },
];

const needSpecs: Array<[string, string, ItemCategory, ItemSize, number, UrgencyLevel]> = [
  ['sh-railway', 'Old Railway Night Shelter', 'blanket', 'ONE_SIZE', 30, 'CRITICAL'],
  ['sh-railway', 'Old Railway Night Shelter', 'sleeping_bag', 'ONE_SIZE', 10, 'HIGH'],
  ['sh-riverbank', 'Riverbank Family Refuge', 'jacket', 'CHILD', 20, 'CRITICAL'],
  ['sh-riverbank', 'Riverbank Family Refuge', 'thermal_wear', 'CHILD', 25, 'HIGH'],
  ['sh-bus-stand', 'Interstate Bus Terminal Care', 'jacket', 'L', 18, 'HIGH'],
  ['sh-bus-stand', 'Interstate Bus Terminal Care', 'blanket', 'ONE_SIZE', 24, 'MEDIUM'],
  ['sh-hospital-gate', 'General Hospital Attendant Shelter', 'thermal_wear', 'M', 16, 'MEDIUM'],
  ['sh-hospital-gate', 'General Hospital Attendant Shelter', 'jacket', 'M', 12, 'LOW'],
];

async function bumpNeed(): Promise<void> {
  const idx = process.argv.indexOf('--bump-need');
  const shelterId = process.argv[idx + 1];
  const category = process.argv[idx + 2] as ItemCategory;
  const size = process.argv[idx + 3] as ItemSize;
  const newQty = Number(process.argv[idx + 4] ?? 4);

  if (!shelterId || !category || !size || Number.isNaN(newQty)) {
    console.error('Usage: --bump-need <shelterId> <category> <size> <newOpenQty>');
    process.exit(1);
  }

  const res = await ddb.send(
    new UpdateCommand({
      TableName: tableName,
      Key: keys.need(shelterId, category, size),
      UpdateExpression: 'SET openQty = :qty, #version = #version + :one, updatedAt = :now',
      ExpressionAttributeNames: { '#version': 'version' },
      ExpressionAttributeValues: {
        ':qty': newQty,
        ':one': 1,
        ':now': new Date().toISOString(),
      },
      ReturnValues: 'ALL_NEW',
    }),
  );

  console.log('Updated need:', res.Attributes);
}

async function seedAll(): Promise<void> {
  const countByPoint = new Map<string, number>();
  for (const [, pointId] of bundleSpecs) {
    countByPoint.set(pointId, (countByPoint.get(pointId) ?? 0) + 1);
  }

  const items: Array<Record<string, unknown>> = [
    ...pointsSeed.map((p) => ({
      ...keys.pointMeta(p.pointId),
      entityType: 'POINT',
      ...p,
      availableCount: countByPoint.get(p.pointId) ?? 0,
    })),
    ...bundleSpecs.map(([bundleId, pointId, category, size, condition, qty]): Bundle => ({
      ...keys.bundle(pointId, bundleId),
      entityType: 'BUNDLE',
      bundleId,
      pointId,
      category,
      size,
      condition,
      qty,
      status: 'AVAILABLE',
      version: 1,
      createdAt: now,
      updatedAt: now,
      GSI1PK: 'STATUS#AVAILABLE',
      GSI1SK: `${pointId}#${category}#${size}#${bundleId}`,
    })),
    ...sheltersSeed.map((s) => ({
      ...keys.shelterMeta(s.shelterId),
      entityType: 'SHELTER',
      ...s,
    })),
    ...needSpecs.map(([shelterId, shelterName, category, size, openQty, urgency]): ShelterNeed => ({
      ...keys.need(shelterId, category, size),
      entityType: 'NEED',
      shelterId,
      shelterName,
      category,
      size,
      openQty,
      urgency,
      version: 1,
      updatedAt: now,
      GSI1PK: 'SHELTER_OPEN',
      GSI1SK: `${URGENCY_RANK[urgency]}#${shelterId}#${category}#${size}`,
    })),
  ];

  // DynamoDB BatchWrite supports up to 25 items per call
  for (let i = 0; i < items.length; i += 25) {
    const batch = items.slice(i, i + 25);
    await ddb.send(
      new BatchWriteCommand({
        RequestItems: {
          [tableName!]: batch.map((Item) => ({ PutRequest: { Item } })),
        },
      }),
    );
  }

  console.log(
    `Seeded ${pointsSeed.length} points, ${bundleSpecs.length} bundles, ${sheltersSeed.length} shelters, ${needSpecs.length} needs into ${tableName}.`,
  );
}

if (process.argv.includes('--bump-need')) {
  await bumpNeed();
} else {
  await seedAll();
}
