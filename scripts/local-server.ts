import http from 'node:http';
import { createHash, createHmac, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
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

// ---------------------------------------------------------------------------
// 1. In-memory single-table DynamoDB engine (strict conditional + Tx support)
// ---------------------------------------------------------------------------
type DdbItem = Record<string, unknown>;
const TABLE_NAME = process.env.TABLE_NAME ?? 'BlanketRunLocal';
process.env.TABLE_NAME = TABLE_NAME;

const store = new Map<string, DdbItem>();
const compositeKey = (pk: unknown, sk: unknown) => `${String(pk)}\u0000${String(sk)}`;
const clone = <T>(val: T): T => (val === undefined ? val : structuredClone(val));

function resolveName(token: string, names?: Record<string, string>): string {
  return token.startsWith('#') && names ? (names[token] ?? token) : token;
}

function resolveValue(token: string, values?: Record<string, unknown>): unknown {
  return token.startsWith(':') && values ? values[token] : token;
}

function evalConditionClause(
  item: DdbItem | undefined,
  clause: string,
  names?: Record<string, string>,
  values?: Record<string, unknown>,
): boolean {
  const trimmed = clause.trim();
  if (!trimmed) return true;

  let m = trimmed.match(/^attribute_exists\(([^)]+)\)$/);
  if (m) {
    const attr = resolveName(m[1].trim(), names);
    return item !== undefined && item[attr] !== undefined;
  }

  m = trimmed.match(/^attribute_not_exists\(([^)]+)\)$/);
  if (m) {
    const attr = resolveName(m[1].trim(), names);
    return item === undefined || item[attr] === undefined;
  }

  m = trimmed.match(/^([#a-zA-Z0-9_]+)\s*(=|<>|>=|<=|>|<)\s*(:[a-zA-Z0-9_]+)$/);
  if (m) {
    if (!item) return false;
    const attr = resolveName(m[1], names);
    const op = m[2];
    const rhs = resolveValue(m[3], values);
    const lhs = item[attr];
    switch (op) {
      case '=':
        return lhs === rhs;
      case '<>':
        return lhs !== rhs;
      case '>=':
        return (lhs as number | string) >= (rhs as number | string);
      case '<=':
        return (lhs as number | string) <= (rhs as number | string);
      case '>':
        return (lhs as number | string) > (rhs as number | string);
      case '<':
        return (lhs as number | string) < (rhs as number | string);
      default:
        return false;
    }
  }

  throw new Error(`Unsupported ConditionExpression clause in local emulator: "${trimmed}"`);
}

function evalCondition(
  item: DdbItem | undefined,
  expr?: string,
  names?: Record<string, string>,
  values?: Record<string, unknown>,
): boolean {
  if (!expr) return true;
  return expr.split(/\s+AND\s+/i).every((clause) => evalConditionClause(item, clause, names, values));
}

function applyUpdateExpr(
  target: DdbItem,
  expr: string,
  names?: Record<string, string>,
  values?: Record<string, unknown>,
): void {
  // Split SET and REMOVE sections
  const setMatch = expr.match(/\bSET\s+([\s\S]*?)(?=\bREMOVE\b|$)/i);
  const removeMatch = expr.match(/\bREMOVE\s+([\s\S]*?)$/i);

  if (setMatch) {
    const assignments = setMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const assignment of assignments) {
      const m = assignment.match(/^([#a-zA-Z0-9_]+)\s*=\s*(.+)$/);
      if (!m) throw new Error(`Unsupported SET assignment: "${assignment}"`);
      const attr = resolveName(m[1], names);
      const rhsRaw = m[2].trim();

      const arith = rhsRaw.match(/^([#a-zA-Z0-9_]+)\s*(\+|-)\s*(:[a-zA-Z0-9_]+)$/);
      if (arith) {
        const baseAttr = resolveName(arith[1], names);
        const op = arith[2];
        const delta = Number(resolveValue(arith[3], values));
        const baseVal = Number(target[baseAttr] ?? 0);
        target[attr] = op === '+' ? baseVal + delta : baseVal - delta;
      } else {
        target[attr] = clone(resolveValue(rhsRaw, values));
      }
    }
  }

  if (removeMatch) {
    const attrs = removeMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const rawAttr of attrs) {
      const attr = resolveName(rawAttr, names);
      delete target[attr];
    }
  }
}

function conditionalCheckError(): Error {
  const err = new Error('The conditional request failed');
  err.name = 'ConditionalCheckFailedException';
  return err;
}

function txCanceledError(reasons: Array<{ Code: string; Message?: string }>): Error & {
  CancellationReasons: Array<{ Code: string; Message?: string }>;
} {
  const err = new Error('Transaction cancelled due to conditional check failure') as Error & {
    CancellationReasons: Array<{ Code: string; Message?: string }>;
  };
  err.name = 'TransactionCanceledException';
  err.CancellationReasons = reasons;
  return err;
}

function isLive(item: DdbItem): boolean {
  if (typeof item.ttl === 'number' && item.ttl <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  return true;
}

async function handleDdbCommand(command: unknown): Promise<unknown> {
  if (command instanceof GetCommand) {
    const { Key } = command.input;
    const item = store.get(compositeKey(Key?.PK, Key?.SK));
    if (!item || !isLive(item)) return {};
    return { Item: clone(item) };
  }

  if (command instanceof PutCommand) {
    const { Item, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues } = command.input;
    if (!Item) throw new Error('PutCommand missing Item');
    const k = compositeKey(Item.PK, Item.SK);
    const existing = store.get(k);
    if (!evalCondition(existing && isLive(existing) ? existing : undefined, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues)) {
      throw conditionalCheckError();
    }
    store.set(k, clone(Item));
    return {};
  }

  if (command instanceof DeleteCommand) {
    const { Key, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues } = command.input;
    const k = compositeKey(Key?.PK, Key?.SK);
    const existing = store.get(k);
    if (!evalCondition(existing, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues)) {
      throw conditionalCheckError();
    }
    store.delete(k);
    return {};
  }

  if (command instanceof UpdateCommand) {
    const {
      Key,
      ConditionExpression,
      UpdateExpression,
      ExpressionAttributeNames,
      ExpressionAttributeValues,
      ReturnValues,
    } = command.input;
    const k = compositeKey(Key?.PK, Key?.SK);
    const existing = store.get(k);
    if (!evalCondition(existing, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues)) {
      throw conditionalCheckError();
    }
    const next = existing ? clone(existing) : { PK: Key?.PK, SK: Key?.SK };
    if (UpdateExpression) {
      applyUpdateExpr(next, UpdateExpression, ExpressionAttributeNames, ExpressionAttributeValues);
    }
    store.set(k, next);
    return ReturnValues === 'ALL_NEW' ? { Attributes: clone(next) } : {};
  }

  if (command instanceof BatchWriteCommand) {
    for (const requests of Object.values(command.input.RequestItems ?? {})) {
      for (const req of requests) {
        if (req.PutRequest?.Item) {
          const item = req.PutRequest.Item;
          store.set(compositeKey(item.PK, item.SK), clone(item));
        } else if (req.DeleteRequest?.Key) {
          const key = req.DeleteRequest.Key;
          store.delete(compositeKey(key.PK, key.SK));
        }
      }
    }
    return {};
  }

  if (command instanceof QueryCommand) {
    const {
      IndexName,
      KeyConditionExpression = '',
      ExpressionAttributeValues,
      ScanIndexForward = true,
      Limit,
    } = command.input;
    const isGsi1 = IndexName === 'GSI1';
    const pkAttr = isGsi1 ? 'GSI1PK' : 'PK';
    const skAttr = isGsi1 ? 'GSI1SK' : 'SK';

    const pkMatch = KeyConditionExpression.match(new RegExp(`${pkAttr}\\s*=\\s*(:[a-zA-Z0-9_]+)`));
    const targetPk = pkMatch ? resolveValue(pkMatch[1], ExpressionAttributeValues) : undefined;

    const beginsMatch = KeyConditionExpression.match(
      new RegExp(`begins_with\\(${skAttr}\\s*,\\s*(:[a-zA-Z0-9_]+)\\)`),
    );
    const skPrefix = beginsMatch ? String(resolveValue(beginsMatch[1], ExpressionAttributeValues)) : undefined;

    const leMatch = KeyConditionExpression.match(new RegExp(`${skAttr}\\s*<=\\s*(:[a-zA-Z0-9_]+)`));
    const skMax = leMatch ? String(resolveValue(leMatch[1], ExpressionAttributeValues)) : undefined;

    let items = Array.from(store.values()).filter((item) => {
      if (!isLive(item)) return false;
      if (targetPk !== undefined && item[pkAttr] !== targetPk) return false;
      const skVal = typeof item[skAttr] === 'string' ? (item[skAttr] as string) : '';
      if (skPrefix !== undefined && !skVal.startsWith(skPrefix)) return false;
      if (skMax !== undefined && skVal > skMax) return false;
      return true;
    });

    items.sort((a, b) => {
      const sa = String(a[skAttr] ?? '');
      const sb = String(b[skAttr] ?? '');
      return ScanIndexForward ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });

    if (Limit !== undefined) {
      items = items.slice(0, Limit);
    }

    return { Items: items.map((i) => clone(i)) };
  }

  if (command instanceof TransactWriteCommand) {
    const txItems = command.input.TransactItems ?? [];
    const reasons: Array<{ Code: string; Message?: string }> = [];
    let failed = false;

    // Stage 1: Validate all conditions against current store snapshot (all-or-nothing)
    const stagedWrites: Array<{ type: 'put' | 'delete'; key: string; value?: DdbItem }> = [];
    for (const op of txItems) {
      if (op.Put) {
        const item = op.Put.Item!;
        const k = compositeKey(item.PK, item.SK);
        const existing = store.get(k);
        const ok = evalCondition(
          existing && isLive(existing) ? existing : undefined,
          op.Put.ConditionExpression,
          op.Put.ExpressionAttributeNames,
          op.Put.ExpressionAttributeValues,
        );
        if (!ok) {
          failed = true;
          reasons.push({ Code: 'ConditionalCheckFailed', Message: `Put condition failed for ${k}` });
        } else {
          reasons.push({ Code: 'None' });
          stagedWrites.push({ type: 'put', key: k, value: clone(item) });
        }
      } else if (op.Update) {
        const k = compositeKey(op.Update.Key?.PK, op.Update.Key?.SK);
        const existing = store.get(k);
        const ok = evalCondition(
          existing,
          op.Update.ConditionExpression,
          op.Update.ExpressionAttributeNames,
          op.Update.ExpressionAttributeValues,
        );
        if (!ok) {
          failed = true;
          reasons.push({ Code: 'ConditionalCheckFailed', Message: `Update condition failed for ${k}` });
        } else {
          reasons.push({ Code: 'None' });
          const next = existing ? clone(existing) : { PK: op.Update.Key?.PK, SK: op.Update.Key?.SK };
          if (op.Update.UpdateExpression) {
            applyUpdateExpr(
              next,
              op.Update.UpdateExpression,
              op.Update.ExpressionAttributeNames,
              op.Update.ExpressionAttributeValues,
            );
          }
          stagedWrites.push({ type: 'put', key: k, value: next });
        }
      } else if (op.Delete) {
        const k = compositeKey(op.Delete.Key?.PK, op.Delete.Key?.SK);
        const existing = store.get(k);
        const ok = evalCondition(
          existing,
          op.Delete.ConditionExpression,
          op.Delete.ExpressionAttributeNames,
          op.Delete.ExpressionAttributeValues,
        );
        if (!ok) {
          failed = true;
          reasons.push({ Code: 'ConditionalCheckFailed', Message: `Delete condition failed for ${k}` });
        } else {
          reasons.push({ Code: 'None' });
          stagedWrites.push({ type: 'delete', key: k });
        }
      } else {
        reasons.push({ Code: 'None' });
      }
    }

    if (failed) {
      throw txCanceledError(reasons);
    }

    // Stage 2: Commit atomically
    for (const w of stagedWrites) {
      if (w.type === 'put' && w.value) {
        store.set(w.key, w.value);
      } else if (w.type === 'delete') {
        store.delete(w.key);
      }
    }
    return {};
  }

  throw new Error(`Unsupported DynamoDB command in local emulator: ${String(command)}`);
}

// Intercept DocumentClient.prototype.send so ALL real Lambda handlers run unmodified
(DynamoDBDocumentClient.prototype as unknown as { send: (cmd: unknown) => Promise<unknown> }).send =
  handleDdbCommand;

// ---------------------------------------------------------------------------
// 1b. Hardened in-memory local auth store
//     - Per-user random 16-byte salt + scryptSync
//     - HMAC-SHA256 signed bearer tokens (prevents forged role escalation)
//     - 6-digit email OTP verification (10-min expiry, 5-attempt lockout)
// ---------------------------------------------------------------------------
const LOCAL_TOKEN_SECRET = randomBytes(32);
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

interface LocalAccount {
  userId: string;
  email: string;
  salt: string;
  passwordHash: string;
  groups: string[];
  verified: boolean;
  otpHash?: string;
  otpExpiresAt?: number;
  otpAttempts: number;
}

const localAccounts = new Map<string, LocalAccount>();
const hashPassword = (pw: string, salt: string) => scryptSync(pw, salt, 32).toString('hex');
const hashOtp = (otp: string, salt: string) =>
  createHash('sha256').update(`${salt}:${otp}`).digest('hex');

function verifySecretHex(computedHex: string, storedHex: string): boolean {
  const a = Buffer.from(computedHex, 'hex');
  const b = Buffer.from(storedHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function issueSignedToken(account: Pick<LocalAccount, 'userId' | 'email' | 'groups'>): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: account.userId,
      email: account.email,
      groups: account.groups,
      exp: Date.now() + TOKEN_TTL_MS,
    }),
  ).toString('base64url');
  const sig = createHmac('sha256', LOCAL_TOKEN_SECRET).update(payload).digest('base64url');
  return `brlocal.${payload}.${sig}`;
}

function verifySignedToken(token: string): { sub: string; email: string; groups: string[] } | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'brlocal') return null;
  const [, payload, sig] = parts;
  const expectedSig = createHmac('sha256', LOCAL_TOKEN_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      email?: string;
      groups?: string[];
      exp?: number;
    };
    if (!decoded.sub || !decoded.email || !Array.isArray(decoded.groups)) return null;
    if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return null;
    return { sub: decoded.sub, email: decoded.email, groups: decoded.groups };
  } catch {
    return null;
  }
}

function seedLocalAccounts(): void {
  localAccounts.clear();
  const presets: Array<[string, string, string, string[]]> = [
    ['vol-1', 'volunteer1@local.test', 'volunteer123', ['volunteer']],
    ['vol-2', 'volunteer2@local.test', 'volunteer123', ['volunteer']],
    ['coord-1', 'coordinator@local.test', 'coordinator123', ['volunteer', 'coordinator']],
    ['admin-1', 'admin@local.test', 'admin1234', ['volunteer', 'coordinator', 'admin']],
  ];
  for (const [userId, email, pw, groups] of presets) {
    const salt = randomBytes(16).toString('hex');
    localAccounts.set(email.toLowerCase(), {
      userId,
      email: email.toLowerCase(),
      salt,
      passwordHash: hashPassword(pw, salt),
      groups,
      verified: true,
      otpAttempts: 0,
    });
  }
}
seedLocalAccounts();

// ---------------------------------------------------------------------------
// 2. Import the REAL Lambda handlers
// ---------------------------------------------------------------------------
const { handler: listPoints } = await import('../amplify/functions/list-points/handler');
const { handler: listBundles } = await import('../amplify/functions/list-bundles/handler');
const { handler: listNeeds } = await import('../amplify/functions/list-needs/handler');
const { handler: listEvents } = await import('../amplify/functions/list-events/handler');
const { handler: claimBundle } = await import('../amplify/functions/claim-bundle/handler');
const { handler: releaseClaim } = await import('../amplify/functions/release-claim/handler');
const { handler: extendLease } = await import('../amplify/functions/extend-lease/handler');
const { handler: createRoute } = await import('../amplify/functions/create-route/handler');
const { handler: deliverStop } = await import('../amplify/functions/deliver-stop/handler');
const { handler: getMyRoute } = await import('../amplify/functions/get-my-route/handler');
const { handler: expireLeases } = await import('../amplify/functions/expire-leases/handler');

// ---------------------------------------------------------------------------
// 3. Seed realistic demo data (includes 2 bundles aged > 48h for Coordinator)
// ---------------------------------------------------------------------------
function seedData(): void {
  store.clear();
  const now = new Date().toISOString();
  const threeDaysAgo = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();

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

  const bundleSpecs: Array<[string, string, ItemCategory, ItemSize, ItemCondition, number, string]> = [
    ['bnd-001', 'pt-north-hall', 'blanket', 'ONE_SIZE', 'new', 10, now],
    ['bnd-002', 'pt-north-hall', 'blanket', 'ONE_SIZE', 'good', 8, threeDaysAgo],
    ['bnd-003', 'pt-north-hall', 'jacket', 'L', 'good', 6, now],
    ['bnd-004', 'pt-north-hall', 'jacket', 'M', 'good', 8, now],
    ['bnd-005', 'pt-north-hall', 'jacket', 'CHILD', 'new', 10, now],
    ['bnd-006', 'pt-north-hall', 'sleeping_bag', 'ONE_SIZE', 'good', 5, now],
    ['bnd-007', 'pt-north-hall', 'thermal_wear', 'M', 'new', 12, now],
    ['bnd-008', 'pt-east-depot', 'blanket', 'ONE_SIZE', 'good', 15, now],
    ['bnd-009', 'pt-east-depot', 'blanket', 'ONE_SIZE', 'fair', 10, threeDaysAgo],
    ['bnd-010', 'pt-east-depot', 'jacket', 'XL', 'good', 6, now],
    ['bnd-011', 'pt-east-depot', 'jacket', 'L', 'new', 8, now],
    ['bnd-012', 'pt-east-depot', 'sleeping_bag', 'ONE_SIZE', 'new', 6, now],
    ['bnd-013', 'pt-east-depot', 'thermal_wear', 'CHILD', 'new', 14, now],
    ['bnd-014', 'pt-east-depot', 'thermal_wear', 'L', 'good', 10, now],
    ['bnd-015', 'pt-central-hub', 'blanket', 'ONE_SIZE', 'new', 12, now],
    ['bnd-016', 'pt-central-hub', 'blanket', 'ONE_SIZE', 'good', 10, now],
    ['bnd-017', 'pt-central-hub', 'jacket', 'S', 'good', 7, now],
    ['bnd-018', 'pt-central-hub', 'jacket', 'M', 'new', 9, now],
    ['bnd-019', 'pt-central-hub', 'sleeping_bag', 'ONE_SIZE', 'good', 4, now],
    ['bnd-020', 'pt-central-hub', 'thermal_wear', 'XL', 'good', 8, now],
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

  const countByPoint = new Map<string, number>();
  const preClaimed = new Set(['bnd-006', 'bnd-007']);
  for (const [bundleId, pointId] of bundleSpecs) {
    if (!preClaimed.has(bundleId)) {
      countByPoint.set(pointId, (countByPoint.get(pointId) ?? 0) + 1);
    }
  }

  for (const p of pointsSeed) {
    const item = {
      ...keys.pointMeta(p.pointId),
      entityType: 'POINT',
      ...p,
      availableCount: countByPoint.get(p.pointId) ?? 0,
    };
    store.set(compositeKey(item.PK, item.SK), item);
  }

  const vol1Lease1 = new Date(Date.now() + 35 * 60_000).toISOString();
  const vol1Lease2 = new Date(Date.now() + 42 * 60_000).toISOString();

  for (const [bundleId, pointId, category, size, condition, qty, ts] of bundleSpecs) {
    const isDemoClaimed = preClaimed.has(bundleId);
    const leaseExpiresAt = bundleId === 'bnd-006' ? vol1Lease1 : vol1Lease2;
    const item: Bundle = {
      ...keys.bundle(pointId, bundleId),
      entityType: 'BUNDLE',
      bundleId,
      pointId,
      category,
      size,
      condition,
      qty,
      status: isDemoClaimed ? 'CLAIMED' : 'AVAILABLE',
      version: isDemoClaimed ? 2 : 1,
      ...(isDemoClaimed ? { claimedBy: 'vol-1', leaseExpiresAt } : {}),
      createdAt: ts,
      updatedAt: ts,
      ...(!isDemoClaimed
        ? {
            GSI1PK: 'STATUS#AVAILABLE',
            GSI1SK: `${pointId}#${category}#${size}#${bundleId}`,
          }
        : {}),
    };
    store.set(compositeKey(item.PK, item.SK), item);
  }

  // Seed realistic active claims & route for Volunteer 1 (demo showcase)
  const demoClaims = [
    {
      ...keys.claim('vol-1', 'bnd-006'),
      entityType: 'CLAIM',
      bundleId: 'bnd-006',
      pointId: 'pt-north-hall',
      volunteerId: 'vol-1',
      category: 'sleeping_bag',
      size: 'ONE_SIZE',
      condition: 'good',
      qty: 5,
      status: 'ACTIVE',
      leaseExpiresAt: vol1Lease1,
      createdAt: now,
      GSI1PK: 'CLAIM#ACTIVE',
      GSI1SK: `${vol1Lease1}#bnd-006`,
    },
    {
      ...keys.claim('vol-1', 'bnd-007'),
      entityType: 'CLAIM',
      bundleId: 'bnd-007',
      pointId: 'pt-north-hall',
      volunteerId: 'vol-1',
      category: 'thermal_wear',
      size: 'M',
      condition: 'new',
      qty: 12,
      status: 'ACTIVE',
      leaseExpiresAt: vol1Lease2,
      createdAt: now,
      GSI1PK: 'CLAIM#ACTIVE',
      GSI1SK: `${vol1Lease2}#bnd-007`,
    },
  ];
  for (const c of demoClaims) {
    store.set(compositeKey(c.PK, c.SK), c);
  }

  const demoRoute = {
    ...keys.route('rt-demo-001'),
    entityType: 'ROUTE',
    routeId: 'rt-demo-001',
    volunteerId: 'vol-1',
    status: 'ACTIVE',
    stops: [
      {
        stopId: 'stop-demo-1',
        bundleId: 'bnd-006',
        pointId: 'pt-north-hall',
        shelterId: 'sh-railway',
        shelterName: 'Old Railway Night Shelter',
        category: 'sleeping_bag',
        size: 'ONE_SIZE',
        qty: 5,
        expectedNeedVersion: 1,
        expectedOpenQty: 10,
        status: 'PENDING',
      },
      {
        stopId: 'stop-demo-2',
        bundleId: 'bnd-007',
        pointId: 'pt-north-hall',
        shelterId: 'sh-hospital-gate',
        shelterName: 'General Hospital Attendant Shelter',
        category: 'thermal_wear',
        size: 'M',
        qty: 12,
        expectedNeedVersion: 1,
        expectedOpenQty: 16,
        status: 'PENDING',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  store.set(compositeKey(demoRoute.PK, demoRoute.SK), demoRoute);

  const vol1Meta = {
    ...keys.volunteerMeta('vol-1'),
    entityType: 'VOLUNTEER',
    userId: 'vol-1',
    displayName: 'volunteer1@local.test',
    activeRouteId: 'rt-demo-001',
    updatedAt: now,
  };
  store.set(compositeKey(vol1Meta.PK, vol1Meta.SK), vol1Meta);

  const seedEvents = [
    {
      ...keys.event('bnd-006', now, 'CLAIM'),
      entityType: 'EVENT',
      entityId: 'bnd-006',
      action: 'CLAIM',
      actor: 'vol-1',
      before: { status: 'AVAILABLE', version: 1 },
      after: { status: 'CLAIMED', version: 2, claimedBy: 'vol-1', leaseExpiresAt: vol1Lease1 },
      createdAt: now,
      GSI1PK: 'EVENT_LOG',
      GSI1SK: `${now}#bnd-006`,
    },
    {
      ...keys.event('bnd-007', now, 'CLAIM'),
      entityType: 'EVENT',
      entityId: 'bnd-007',
      action: 'CLAIM',
      actor: 'vol-1',
      before: { status: 'AVAILABLE', version: 1 },
      after: { status: 'CLAIMED', version: 2, claimedBy: 'vol-1', leaseExpiresAt: vol1Lease2 },
      createdAt: now,
      GSI1PK: 'EVENT_LOG',
      GSI1SK: `${now}#bnd-007`,
    },
  ];
  for (const ev of seedEvents) {
    store.set(compositeKey(ev.PK, ev.SK), ev);
  }

  for (const s of sheltersSeed) {
    const item = {
      ...keys.shelterMeta(s.shelterId),
      entityType: 'SHELTER',
      ...s,
    };
    store.set(compositeKey(item.PK, item.SK), item);
  }

  for (const [shelterId, shelterName, category, size, openQty, urgency] of needSpecs) {
    const item: ShelterNeed = {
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
    };
    store.set(compositeKey(item.PK, item.SK), item);
  }
}

seedData();

// ---------------------------------------------------------------------------
// 4. Minimal API Gateway v2 HTTP server router
// ---------------------------------------------------------------------------
interface RouteDef {
  method: string;
  regex: RegExp;
  paramNames: string[];
  protected: boolean;
  handler: (event: APIGatewayProxyEventV2) => Promise<unknown>;
}

const ROUTES: RouteDef[] = [
  { method: 'GET', regex: /^\/points$/, paramNames: [], protected: false, handler: listPoints },
  { method: 'GET', regex: /^\/points\/([^/]+)\/bundles$/, paramNames: ['id'], protected: false, handler: listBundles },
  { method: 'GET', regex: /^\/me\/points\/([^/]+)\/bundles$/, paramNames: ['id'], protected: true, handler: listBundles },
  { method: 'GET', regex: /^\/needs$/, paramNames: [], protected: false, handler: listNeeds },
  { method: 'GET', regex: /^\/shelters\/needs$/, paramNames: [], protected: true, handler: listNeeds },
  { method: 'POST', regex: /^\/bundles\/([^/]+)\/claim$/, paramNames: ['id'], protected: true, handler: claimBundle },
  { method: 'POST', regex: /^\/claims\/([^/]+)\/release$/, paramNames: ['bundleId'], protected: true, handler: releaseClaim },
  { method: 'POST', regex: /^\/claims\/([^/]+)\/extend$/, paramNames: ['bundleId'], protected: true, handler: extendLease },
  { method: 'POST', regex: /^\/routes$/, paramNames: [], protected: true, handler: createRoute },
  { method: 'POST', regex: /^\/routes\/([^/]+)\/stops\/([^/]+)\/deliver$/, paramNames: ['id', 'stopId'], protected: true, handler: deliverStop },
  { method: 'GET', regex: /^\/me\/route$/, paramNames: [], protected: true, handler: getMyRoute },
  { method: 'GET', regex: /^\/events$/, paramNames: [], protected: true, handler: listEvents },
];

function parseLocalAuth(authHeader?: string): { sub: string; email: string; groups: string[] } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return verifySignedToken(token);
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type,Idempotency-Key',
};

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const PORT = Number(process.env.PORT ?? 3001);

const server = http.createServer(async (req, res) => {
  try {
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    const pathname = url.pathname;
    const rawBody = method === 'POST' ? await readBody(req) : '';

    // Local testing helper endpoints (never exist in AWS deploy)
    if (method === 'GET' && pathname === '/_local/health') {
      sendJson(res, 200, { ok: true, mode: 'local-emulator', itemCount: store.size });
      return;
    }
    if (method === 'POST' && pathname === '/_local/reset') {
      seedData();
      sendJson(res, 200, { ok: true, message: 'Local DynamoDB reset & re-seeded (3 points, 20 bundles, 4 shelters, 8 needs).' });
      return;
    }
    if (method === 'POST' && pathname === '/_local/auth/signup') {
      const payload = rawBody ? (JSON.parse(rawBody) as { email?: string; password?: string }) : {};
      const email = String(payload.email ?? '').trim().toLowerCase();
      const password = String(payload.password ?? '');
      if (!email || !email.includes('@')) {
        sendJson(res, 400, { error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 8) {
        sendJson(res, 400, { error: 'Password must be at least 8 characters.' });
        return;
      }
      if (localAccounts.has(email)) {
        sendJson(res, 409, { error: 'An account with this email already exists. Please sign in.' });
        return;
      }
      const userId = `vol-${randomUUID().slice(0, 8)}`;
      const salt = randomBytes(16).toString('hex');
      const otp = String(randomInt(100000, 999999));
      const account: LocalAccount = {
        userId,
        email,
        salt,
        passwordHash: hashPassword(password, salt),
        groups: ['volunteer'],
        verified: false,
        otpHash: hashOtp(otp, salt),
        otpExpiresAt: Date.now() + OTP_TTL_MS,
        otpAttempts: 0,
      };
      localAccounts.set(email, account);
      console.log(`[local-auth] Verification code for ${email}: ${otp} (expires in 10 min)`);
      sendJson(res, 201, {
        verificationRequired: true,
        email: account.email,
        devOtpPreview: otp,
        message: 'Verification code generated. Check your local server console (or dev preview).',
      });
      return;
    }
    if (method === 'POST' && pathname === '/_local/auth/verify') {
      const payload = rawBody ? (JSON.parse(rawBody) as { email?: string; code?: string }) : {};
      const email = String(payload.email ?? '').trim().toLowerCase();
      const code = String(payload.code ?? '').trim();
      const account = localAccounts.get(email);
      if (!account) {
        sendJson(res, 404, { error: 'Account not found.' });
        return;
      }
      if (account.verified) {
        sendJson(res, 200, {
          userId: account.userId,
          email: account.email,
          groups: account.groups,
          token: issueSignedToken(account),
        });
        return;
      }
      if (account.otpAttempts >= MAX_OTP_ATTEMPTS) {
        sendJson(res, 429, { error: 'Too many invalid attempts. Please request a new code.' });
        return;
      }
      if (!account.otpHash || !account.otpExpiresAt || account.otpExpiresAt <= Date.now()) {
        sendJson(res, 400, { error: 'Verification code expired. Please resend a new code.' });
        return;
      }
      if (!verifySecretHex(hashOtp(code, account.salt), account.otpHash)) {
        account.otpAttempts += 1;
        sendJson(res, 400, {
          error: `Invalid verification code (${MAX_OTP_ATTEMPTS - account.otpAttempts} attempts left).`,
        });
        return;
      }
      account.verified = true;
      delete account.otpHash;
      delete account.otpExpiresAt;
      account.otpAttempts = 0;
      sendJson(res, 200, {
        userId: account.userId,
        email: account.email,
        groups: account.groups,
        token: issueSignedToken(account),
      });
      return;
    }
    if (method === 'POST' && pathname === '/_local/auth/resend') {
      const payload = rawBody ? (JSON.parse(rawBody) as { email?: string }) : {};
      const email = String(payload.email ?? '').trim().toLowerCase();
      const account = localAccounts.get(email);
      if (!account) {
        sendJson(res, 404, { error: 'Account not found.' });
        return;
      }
      if (account.verified) {
        sendJson(res, 400, { error: 'Account is already verified.' });
        return;
      }
      const otp = String(randomInt(100000, 999999));
      account.otpHash = hashOtp(otp, account.salt);
      account.otpExpiresAt = Date.now() + OTP_TTL_MS;
      account.otpAttempts = 0;
      console.log(`[local-auth] Resent verification code for ${email}: ${otp} (expires in 10 min)`);
      sendJson(res, 200, { ok: true, devOtpPreview: otp });
      return;
    }
    if (method === 'POST' && pathname === '/_local/auth/signin') {
      const payload = rawBody ? (JSON.parse(rawBody) as { email?: string; password?: string }) : {};
      const email = String(payload.email ?? '').trim().toLowerCase();
      const password = String(payload.password ?? '');
      const account = localAccounts.get(email);
      if (!account || !verifySecretHex(hashPassword(password, account.salt), account.passwordHash)) {
        sendJson(res, 401, { error: 'Invalid email or password.' });
        return;
      }
      if (!account.verified) {
        sendJson(res, 403, { error: 'Please verify your email first.', verificationRequired: true });
        return;
      }
      sendJson(res, 200, {
        userId: account.userId,
        email: account.email,
        groups: account.groups,
        token: issueSignedToken(account),
      });
      return;
    }
    if (method === 'POST' && pathname === '/_local/auth/google') {
      const payload = rawBody ? (JSON.parse(rawBody) as { email?: string }) : {};
      const email = String(payload.email ?? 'google.volunteer@local.test').trim().toLowerCase();
      let account = localAccounts.get(email);
      if (!account) {
        const salt = randomBytes(16).toString('hex');
        account = {
          userId: `google-${randomUUID().slice(0, 8)}`,
          email,
          salt,
          passwordHash: hashPassword(randomBytes(24).toString('hex'), salt),
          groups: ['volunteer'],
          verified: true,
          otpAttempts: 0,
        };
        localAccounts.set(email, account);
      }
      sendJson(res, 200, {
        userId: account.userId,
        email: account.email,
        groups: account.groups,
        token: issueSignedToken(account),
      });
      return;
    }
    if (method === 'POST' && pathname === '/_local/bump-need') {
      const payload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      const shelterId = String(payload.shelterId ?? 'sh-railway');
      const category = String(payload.category ?? 'blanket') as ItemCategory;
      const size = String(payload.size ?? 'ONE_SIZE') as ItemSize;
      const newQty = Number(payload.openQty ?? 4);
      const k = compositeKey(`SHELTER#${shelterId}`, `NEED#${category}#${size}`);
      const item = store.get(k);
      if (!item) {
        sendJson(res, 404, { error: `Need ${shelterId}/${category}/${size} not found` });
        return;
      }
      item.openQty = newQty;
      item.version = Number(item.version ?? 1) + 1;
      item.updatedAt = new Date().toISOString();
      if (newQty <= 0) {
        delete item.GSI1PK;
        delete item.GSI1SK;
      }
      sendJson(res, 200, { ok: true, need: item });
      return;
    }
    if (method === 'POST' && pathname === '/_local/expire-leases') {
      const payload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      if (payload.forceExpireAll) {
        const past = new Date(Date.now() - 60_000).toISOString();
        for (const item of store.values()) {
          if (item.entityType === 'CLAIM') {
            item.leaseExpiresAt = past;
            item.GSI1SK = `${past}#${String(item.bundleId)}`;
          } else if (item.entityType === 'BUNDLE' && item.status === 'CLAIMED') {
            item.leaseExpiresAt = past;
          }
        }
      }
      const result = await expireLeases();
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    // Match real API Gateway routes
    let matched: RouteDef | undefined;
    let params: Record<string, string> = {};
    for (const r of ROUTES) {
      if (r.method !== method) continue;
      const m = pathname.match(r.regex);
      if (m) {
        matched = r;
        r.paramNames.forEach((name, i) => {
          params[name] = decodeURIComponent(m[i + 1]);
        });
        break;
      }
    }

    if (!matched) {
      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
      return;
    }

    const claims = matched.protected ? parseLocalAuth(req.headers.authorization) : null;
    if (matched.protected && !claims) {
      sendJson(res, 401, { error: 'Unauthorized (missing local Bearer token)', code: 'UNAUTHORIZED' });
      return;
    }

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers[k] = v;
    }

    const queryStringParameters: Record<string, string> = {};
    for (const [k, v] of url.searchParams.entries()) {
      queryStringParameters[k] = v;
    }

    const event = {
      version: '2.0',
      routeKey: `${method} ${pathname}`,
      rawPath: pathname,
      rawQueryString: url.searchParams.toString(),
      headers,
      pathParameters: Object.keys(params).length > 0 ? params : undefined,
      queryStringParameters: Object.keys(queryStringParameters).length > 0 ? queryStringParameters : undefined,
      body: rawBody || undefined,
      isBase64Encoded: false,
      requestContext: {
        accountId: 'local',
        apiId: 'local-api',
        domainName: `localhost:${PORT}`,
        domainPrefix: 'localhost',
        http: {
          method,
          path: pathname,
          protocol: 'HTTP/1.1',
          sourceIp: '127.0.0.1',
          userAgent: String(req.headers['user-agent'] ?? 'local'),
        },
        requestId: randomUUID(),
        routeKey: `${method} ${pathname}`,
        stage: '$default',
        time: new Date().toISOString(),
        timeEpoch: Date.now(),
        ...(claims
          ? {
              authorizer: {
                jwt: {
                  claims: {
                    sub: claims.sub,
                    email: claims.email,
                    'cognito:groups': claims.groups,
                  },
                  scopes: [],
                },
              },
            }
          : {}),
      },
    } as APIGatewayProxyEventV2;

    const lambdaRes = (await matched.handler(event)) as APIGatewayProxyStructuredResultV2;
    const statusCode = lambdaRes.statusCode ?? 200;
    res.writeHead(statusCode, {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
      ...(lambdaRes.headers as Record<string, string> | undefined),
    });
    res.end(lambdaRes.body ?? '');
  } catch (err) {
    console.error('[local-server error]', err);
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Blanket Run local API server running at http://localhost:${PORT}`);
  console.log('Seeded 3 collection points, 20 bundles (2 aged >48h), 4 shelters, 8 needs.');
  console.log('Helper routes: GET /_local/health, POST /_local/bump-need, POST /_local/expire-leases, POST /_local/reset');
});
