import { reportPage } from './reports';
import { classify } from './assistant';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { createHash } from 'node:crypto';
import { getDocClient, getTableName, keys } from '../lib/dynamo';
import { HttpError, isConditionalCheckFailed } from '../lib/errors';
import { getHeader, handleError, json, parseJsonBody, requireAuth, type AuthContext } from '../lib/http';
import type { CollectionPoint, Shelter, AuditEvent } from '../lib/types';
import {
  active,
  compatible,
  type Need,
  type Person,
  type Stock,
  type Assignment,
  type Notice,
  type Workspace,
} from './model';
import { personKey, staff, required, catalog, type Input } from './catalog';
import { dispatch, dispatchActions } from './dispatch';
import { execute, ensure, allow, rows, get, Transaction, type Stored } from './store';

async function profile(auth: AuthContext) {
  const k = personKey(auth.userId);
  const found = await get<Person>(k);
  if (found) {
    // Only an active Cognito administrator can retain the privileged bootstrap role.
    if ((found.role === 'admin') !== auth.isAdmin) {
      const tx = new Transaction(auth.userId, 'syncAccess');
      const role = auth.isAdmin ? 'admin' : 'volunteer';
      const next = tx.save<Person>(found, { ...found, role });
      tx.audit(auth.userId, { role: found.role }, { role });
      await tx.commit();
      return next;
    }
    return found;
  }
  const role = auth.isCoordinator
    ? auth.role
    : auth.groups.includes('shelter')
      ? 'shelter'
      : 'volunteer';
  const p: Stored<Person> = {
    ...k,
    userId: auth.userId,
    name: auth.email?.split('@')[0] || auth.userId,
    role,
    available: true,
    capacity: 100,
    load: 0,
    version: 1,
  };
  // Local demo accounts are associated by the local seed, never by client claims.
  try {
    await getDocClient().send(
      new PutCommand({
        TableName: getTableName(),
        Item: p,
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    return p;
  } catch (e) {
    if (isConditionalCheckFailed(e)) return required<Person>(k);
    throw e;
  }
}
async function workspace(me: Person): Promise<Workspace> {
  const ops = staff(me),
    isShelter = me.role === 'shelter';
  const [points, shelters, assignments, people, inboxes] = await Promise.all([
    rows<CollectionPoint>('POINT_LIST', '', true),
    rows<Shelter>('SHELTER_LIST', '', true),
    rows<Assignment>('RUNS'),
    ops ? rows<Person>('PEOPLE') : [],
    Promise.all(
      [
        me.userId,
        ...(ops ? ['staff'] : isShelter && me.shelterId ? ['shelter#' + me.shelterId] : []),
      ].map((id) => rows<Notice>('INBOX#' + id)),
    ),
  ]);
  const runs = assignments.filter(
    (a) =>
      ops ||
      (isShelter
        ? a.shelterId === me.shelterId && !['OFFERED', 'DECLINED'].includes(a.status)
        : a.volunteerId === me.userId),
  );
  const [stock, requests] = await Promise.all([
    isShelter ? [] : Promise.all(points.map((p) => rows<Stock>('POINT#' + p.pointId, 'BUNDLE#'))),
    Promise.all(
      shelters
        .filter((s) => !isShelter || me.shelterId === s.shelterId)
        .map((s) => rows<Need>('SHELTER#' + s.shelterId, 'NEED#')),
    ),
  ]);
  const linked =
    ops || isShelter
      ? []
      : [
          ...new Set(
            runs.filter(active).map((a) => 'request#' + a.shelterId + '#' + a.category + '#' + a.size),
          ),
        ];
  const changes = await Promise.all(linked.map((id) => rows<Notice>('INBOX#' + id)));
  return {
    verification: process.env.REQUIRE_HANDOVER_CODE === 'true',
    assistant: !!process.env.SAM_MODEL_ID,
    me,
    points,
    shelters: shelters.map((s) =>
      ops || s.shelterId === me.shelterId || runs.some((a) => active(a) && a.shelterId === s.shelterId)
        ? s
        : { ...s, contact: '' },
    ),
    runs,
    people,
    events: [],
    stock: stock.flat().filter((b) => ops || b.status === 'AVAILABLE' || b.claimedBy === me.userId),
    requests: requests
      .flat()
      .filter(
        (n) =>
          ops ||
          isShelter ||
          n.openQty > 0 ||
          runs.some((a) => a.shelterId === n.shelterId && active(a)),
      ),
    notifications: [...inboxes, ...changes]
      .flat()
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 100),
  };
}

export const handler = async (event: APIGatewayProxyEventV2) => {
  try {
    const auth = requireAuth(event);
    const me = await profile(auth);
    allow(!me.suspended);
    const path = event.rawPath;
    if (event.requestContext.http.method === 'GET') {
      if (path === '/reports') {
        allow(staff(me));
        return json(200, await reportPage(event.queryStringParameters ?? {}));
      }
      if (path === '/events') {
        const limit = Math.min(100, Math.max(1, Number(event.queryStringParameters?.limit) || 40));
        const events = (await rows<AuditEvent>('EVENT_LOG', '', true))
          .reverse()
          .filter((e) => staff(me) || e.actor === me.userId);
        return json(200, { events: events.slice(0, limit) });
      }
      if (path.startsWith('/me/points/')) {
        const pointId = event.pathParameters?.id!;
        const point = await required<CollectionPoint>(keys.pointMeta(pointId));
        const { category, size } = event.queryStringParameters ?? {};
        const bundles = (await rows<Stock>('POINT#' + pointId, 'BUNDLE#'))
          .filter((b) => (!category || b.category === category) && (!size || b.size === size))
          .map((b) => ({
            ...b,
            assignmentId: undefined,
            isClaimedByMe: me.userId === b.claimedBy,
            claimedBy: staff(me) ? b.claimedBy : undefined,
          }));
        return json(200, { point, bundles });
      }
      const data = await workspace(me);
      if (path === '/shelters/needs') {
        const filter = event.queryStringParameters?.shelterId;
        return json(200, {
          shelters: data.shelters,
          needs: data.requests.filter((n) => n.openQty > 0 && (!filter || filter === n.shelterId)),
        });
      }
      if (path === '/me/route') {
        const stops = data.runs
          .filter((a) => a.volunteerId === me.userId && active(a))
          .map((a) => ({
            ...a,
            stopId: a.id,
            shelterName: data.shelters.find((s) => s.shelterId === a.shelterId)?.name,
          }));
        return json(200, {
          route: stops.length ? { routeId: me.userId, status: 'ACTIVE', stops } : null,
          claims: stops.filter((a) => a.status === 'RESERVED'),
        });
      }
      return json(200, data);
    }
    const b = parseJsonBody<Input>(event);
    ensure(b && typeof b === 'object' && !Array.isArray(b), 'Expected an object.', 400);
    const action =
      event.pathParameters?.action ??
      (path.endsWith('/claim') ? 'reserve' : path.endsWith('/extend') ? 'extend' : 'cancel');
    if (action === 'assistant') return json(200, await classify(b.question));
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([path, b]))
      .digest('hex');
    const result = await execute(
      me.userId,
      action,
      getHeader(event, 'Idempotency-Key') ?? '',
      fingerprint,
      async (tx) => {
        if (!event.pathParameters?.action) {
          // Legacy button clients submit a bundle only. Match it before allowing any reservation.
          if (action === 'reserve') {
            const bundleId = event.pathParameters?.id!;
            ensure(typeof b.pointId === 'string', 'Point required.', 400);
            const stock = await required<Stock>(keys.bundle(b.pointId, bundleId));
            const needs = await rows<Need>('SHELTER_OPEN', '', true);
            const need = needs.find(
              (n) => (!b.shelterId || n.shelterId === b.shelterId) && compatible(stock, n, Date.now()),
            );
            ensure(need, 'No compatible request available.');
            Object.assign(b, {
              bundleId,
              shelterId: need.shelterId,
              bundleVersion: b.version,
              needVersion: need.version,
            });
          } else {
            const run = (await rows<Assignment>('RUNS')).find(
              (a) => a.bundleId === event.pathParameters?.bundleId && a.status === 'RESERVED',
            );
            ensure(run, 'No pending reservation.');
            Object.assign(b, { id: run.id, version: run.version });
          }
        }
        const r = dispatchActions.includes(action)
          ? await dispatch(tx, me, b)
          : await catalog(tx, me, b);
        tx.guard(me);
        return r;
      },
    );
    return json(200, result);
  } catch (e) {
    return handleError(e, event.requestContext.requestId);
  }
};

export async function expireReservations() {
  const runs = await rows<Assignment>('RUNS');
  const system: Stored<Person> = {
    ...personKey('system:expiry'),
    userId: 'system:expiry',
    name: 'Schedule',
    role: 'coordinator',
    load: 0,
    capacity: 1,
    available: false,
    version: 1,
  };
  let expiredCount = 0;
  for (const a of runs) {
    if (
      !a.leaseExpiresAt ||
      Date.parse(a.leaseExpiresAt) > Date.now() ||
      !['RESERVED', 'OFFERED'].includes(a.status)
    )
      continue;
    try {
      await execute(system.userId, 'expire', a.id + '-' + a.version, a.id, (tx) =>
        dispatch(tx, system, { id: a.id, version: a.version }),
      );
      expiredCount++;
    } catch (e) {
      if (!(e instanceof HttpError && e.statusCode === 409)) throw e;
    }
  }
  return expiredCount;
}
