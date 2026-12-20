import { randomUUID } from 'node:crypto';
import { keys } from '../lib/dynamo';
import {
  isValidCategory,
  isValidSize,
  CONDITIONS,
  URGENCY_LEVELS,
  URGENCY_RANK,
  type CollectionPoint,
  type Shelter,
  type ItemCondition,
  type UrgencyLevel,
} from '../lib/types';
import { allow, ensure, get, key, Transaction, type Stored } from './store';
import type { Person, Stock, Need, Role } from './model';
export type Input = Record<string, unknown>;
export function text(x: unknown, label: string, max = 160) {
  ensure(
    typeof x === 'string' && x.trim().length > 0 && x.trim().length <= max,
    'Provide a valid ' + label + '.',
    400,
  );
  return x.trim();
}
export function qty(x: unknown, min = 1, max = 100000) {
  ensure(
    typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max,
    `Quantity must be ${min}–${max}.`,
    400,
  );
  return x;
}
function coordinate(value: unknown, max: number) {
  ensure(
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max,
    'Check the coordinates.',
    400,
  );
  return value;
}
export const staff = (p: Person) => p.role === 'admin' || p.role === 'coordinator';
export const mayReceive = (p: Person, s: string) =>
  staff(p) || (p.role === 'shelter' && p.shelterId === s);
export async function required<T>(id: { PK: string; SK: string }) {
  const data = await get<T>(id);
  ensure(data, 'Record unavailable. Refresh and try again.', 404);
  return data;
}
export function check(record: { version?: number }, expected: unknown) {
  ensure((record.version ?? 0) === expected, 'The record changed. Review the latest version.');
}
export const personKey = (user: string) => key('PEOPLE', user);
export function identity(b: Input) {
  const { category, size } = b;
  ensure(
    typeof category === 'string' &&
      isValidCategory(category) &&
      typeof size === 'string' &&
      isValidSize(size),
    'Invalid category or size.',
    400,
  );
  return { category, size };
}
export function saveNeed(tx: Transaction, prior: Stored<Need> | undefined, n: Need) {
  const visible = n.openQty > 0 && !n.closed;
  return tx.save<Need>(prior, {
    ...n,
    GSI1PK: visible ? 'SHELTER_OPEN' : undefined,
    GSI1SK: visible ? [URGENCY_RANK[n.urgency], n.shelterId, n.category, n.size].join('#') : undefined,
  } as Need);
}
function condition(c: unknown) {
  ensure(CONDITIONS.includes(c as ItemCondition), 'Invalid condition.', 400);
  return c as ItemCondition;
}
export async function catalog(tx: Transaction, me: Stored<Person>, b: Input) {
  const { action, now } = tx;
  if (action === 'profile' || action === 'access') {
    const self = action === 'profile';
    if (!self) allow(me.role === 'admin' && b.userId !== me.userId);
    const user = self ? me : await required<Person>(personKey(text(b.userId, 'user')));
    check(user, b.version);
    const next = { ...user };
    if (self) {
      next.name = text(b.name, 'display name', 80);
      next.vehicle = typeof b.vehicle === 'string' ? b.vehicle.slice(0, 50) : '';
      next.area = typeof b.area === 'string' ? b.area.slice(0, 80) : '';
      next.capacity = qty(b.capacity, Math.max(1, user.load), 10000);
      next.available = b.available === true;
      next.location =
        b.share === true
          ? { lat: coordinate(b.lat, 90), lng: coordinate(b.lng, 180), at: now }
          : undefined;
    } else {
      ensure(
        ['shelter', 'coordinator', 'volunteer'].includes(String(b.role)) && typeof b.role === 'string',
        'Select a supported role.',
        400,
      );
      allow(user.role !== 'admin');
      ensure(user.load === 0, 'Resolve active deliveries before changing access.');
      next.role = b.role as Role;
      next.suspended = b.suspended === true;
      next.shelterId =
        next.role === 'shelter'
          ? (await required<Shelter>(keys.shelterMeta(text(b.shelterId, 'shelter')))).shelterId
          : undefined;
    }
    tx.save(user, next);
    tx.audit(
      user.userId,
      { role: user.role },
      { role: next.role, suspended: next.suspended, shelterId: next.shelterId },
    );
    return { id: user.userId };
  }
  if (action === 'read') {
    tx.save(me, { ...me, readAt: now });
    return { at: now };
  }
  if (action === 'point' || action === 'shelter') {
    allow(staff(me));
    const point = action === 'point';
    const id = b.id ? text(b.id, 'location') : (point ? 'pt-' : 'sh-') + randomUUID();
    const k = point ? keys.pointMeta(id) : keys.shelterMeta(id);
    const old = b.id ? await required<CollectionPoint | Shelter>(k) : undefined;
    if (old) check(old, b.version);
    const item = {
      ...old,
      ...k,
      name: text(b.name, 'location name'),
      address: text(b.address, 'address'),
      hours: text(b.hours, 'hours'),
      lat: coordinate(b.lat, 90),
      lng: coordinate(b.lng, 180),
      GSI1SK: id,
      ...(point
        ? {
            entityType: 'POINT',
            pointId: id,
            availableCount: (old as CollectionPoint)?.availableCount ?? 0,
            leaseMinutes: qty(b.leaseMinutes ?? 45, 1, 240),
            GSI1PK: 'POINT_LIST',
          }
        : {
            entityType: 'SHELTER',
            shelterId: id,
            contact: text(b.contact, 'contact'),
            GSI1PK: 'SHELTER_LIST',
          }),
    };
    tx.save<object>(old, item);
    tx.audit(id, null, { name: item.name });
    return { id };
  }
  if (action === 'request') {
    const shelterId = text(b.shelterId, 'shelter');
    allow(mayReceive(me, shelterId));
    const shelter = await required<Shelter>(keys.shelterMeta(shelterId));
    const { category, size } = identity(b);
    const k = keys.need(shelterId, category, size);
    const prior = await get<Need>(k);
    check(prior ?? {}, b.version);
    const urgency = b.urgency as UrgencyLevel;
    ensure(URGENCY_LEVELS.includes(urgency), 'Invalid urgency.', 400);
    const closed = b.closed === true,
      deliveredQty = prior?.deliveredQty ?? 0,
      reservedQty = prior?.reservedQty ?? 0;
    const requestedQty = closed ? deliveredQty : qty(b.requestedQty, deliveredQty + 1);
    const deadline = b.deadline && !closed ? text(b.deadline, 'deadline') : undefined;
    ensure(!deadline || Date.parse(deadline) > Date.now(), 'Choose a future deadline.', 400);
    const minCondition = condition(b.minCondition ?? 'fair'),
      partial = b.partial !== false;
    ensure(
      !reservedQty ||
        (minCondition === (prior?.minCondition ?? 'fair') && partial === (prior?.partial ?? true)),
      'Resolve existing allocations before changing acceptance rules.',
    );
    ensure(
      partial || requestedQty - deliveredQty <= 100,
      'A single delivery must fit in one bundle of at most 100 items.',
      400,
    );
    const next = saveNeed(tx, prior, {
      ...k,
      entityType: 'NEED',
      category,
      size,
      shelterId,
      shelterName: shelter.name,
      urgency,
      requestedQty,
      reservedQty,
      deliveredQty,
      deadline,
      closed,
      minCondition,
      partial,
      instructions: typeof b.instructions === 'string' ? b.instructions.slice(0, 300) : '',
      openQty: requestedQty - deliveredQty,
      version: 0,
      updatedAt: now,
    });
    tx.audit(shelterId, prior ? { openQty: prior.openQty, urgency: prior.urgency } : null, {
      category,
      size,
      openQty: next.openQty,
      reservedQty,
      urgency,
      closed,
    });
    const message =
      shelter.name + ' · ' + category + ' ' + size + ' · ' + next.openQty + ' outstanding · ' + urgency;
    tx.notify('staff', message);
    tx.notify('request#' + shelterId + '#' + category + '#' + size, message);
    return { version: next.version, overcommitted: reservedQty > next.openQty };
  }
  allow(staff(me));
  const pointId = text(b.pointId, 'collection point');
  const point = await required<CollectionPoint>(keys.pointMeta(pointId));
  const updateCount = (delta: number) => {
    ensure(point.availableCount + delta >= 0, 'Stock discrepancy. Reconcile this location.');
    tx.save(point, { ...point, availableCount: point.availableCount + delta });
  };
  if (action === 'donation') {
    const { category, size } = identity(b),
      itemCondition = condition(b.condition);
    const received = qty(b.received),
      accepted = qty(b.accepted, 0, received),
      batch = qty(b.bundleSize, 1, 100);
    const count = Math.ceil(accepted / batch);
    ensure(count <= 95, 'Divide this intake into receipts of up to 95 bundles.', 400);
    const donationId = 'dn-' + randomUUID();
    const bundleIds: string[] = [];
    for (let i = 0; i < count; i++) {
      const bundleId = 'bn-' + randomUUID();
      bundleIds.push(bundleId);
      tx.insert({
        ...keys.bundle(pointId, bundleId),
        entityType: 'BUNDLE',
        bundleId,
        donationId,
        pointId,
        category,
        size,
        condition: itemCondition,
        qty: Math.min(batch, accepted - i * batch),
        status: 'AVAILABLE',
        version: 1,
        createdAt: now,
        updatedAt: now,
        GSI1PK: 'STATUS#AVAILABLE',
        GSI1SK: [pointId, category, size, bundleId].join('#'),
      });
    }
    const receipt = {
      donationId,
      pointId,
      received,
      accepted,
      rejected: received - accepted,
      category,
      size,
      condition: itemCondition,
      bundleIds,
    };
    tx.insert({
      ...key('POINT#' + pointId, 'DONATION#' + donationId),
      ...receipt,
      createdAt: now,
      actor: me.userId,
    });
    updateCount(count);
    tx.audit(donationId, null, receipt);
    return receipt;
  }
  ensure(action === 'split' || action === 'adjust', 'Unknown operation.', 400);
  const bundle = await required<Stock>(keys.bundle(pointId, text(b.bundleId, 'bundle')));
  check(bundle, b.version);
  ensure(bundle.status === 'AVAILABLE', 'Only available stock can be changed.');
  const split = action === 'split',
    quantity = qty(b.qty, 1, bundle.qty - (split ? 1 : 0));
  const left = bundle.qty - quantity;
  const reason = split ? 'Split bundle' : text(b.reason, 'adjustment reason');
  const childId = split ? 'bn-' + randomUUID() : undefined;
  if (childId) {
    tx.insert({
      ...bundle,
      ...keys.bundle(pointId, childId),
      parentId: bundle.bundleId,
      bundleId: childId,
      version: 1,
      qty: quantity,
      createdAt: now,
      updatedAt: now,
      GSI1SK: [pointId, bundle.category, bundle.size, childId].join('#'),
    });
    updateCount(1);
  } else if (!left) updateCount(-1);
  tx.save<Stock>(bundle, {
    ...bundle,
    qty: left,
    status: left ? 'AVAILABLE' : 'REMOVED',
    GSI1PK: left ? bundle.GSI1PK : undefined,
    GSI1SK: left ? bundle.GSI1SK : undefined,
  });
  tx.audit(bundle.bundleId, { qty: bundle.qty }, { qty: left, quantity, childId, pointId }, reason);
  return { childId, remaining: left };
}
