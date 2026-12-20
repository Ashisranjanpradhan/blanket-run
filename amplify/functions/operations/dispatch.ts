import { verify } from './verification';
import { randomUUID } from 'node:crypto';
import { keys, computeLeaseExpiresAt } from '../lib/dynamo';
import type { CollectionPoint } from '../lib/types';
import {
  blocked,
  compatible,
  active,
  type Assignment,
  type Person,
  type Need,
  type Stock,
} from './model';
import { key, allow, ensure, Transaction, type Stored } from './store';
import {
  required,
  personKey,
  saveNeed,
  check,
  staff,
  mayReceive,
  qty,
  text,
  type Input,
} from './catalog';

const runKey = (id: string) => key('RUNS', id);
const loadNeed = (shelter: string, b: Stock) => required<Need>(keys.need(shelter, b.category, b.size));
export const dispatchActions = [
  'reserve',
  'code',
  'offer',
  'accept',
  'decline',
  'pickup',
  'handover',
  'receipt',
  'cancel',
  'extend',
  'reroute',
  'return',
  'restock',
  'issue',
  'resolve',
];

export async function dispatch(tx: Transaction, me: Stored<Person>, b: Input) {
  const { action, now } = tx;
  const time = Date.parse(now);
  const create = action === 'offer' || action === 'reserve';
  const old = create ? undefined : await required<Assignment>(runKey(text(b.id, 'assignment')));
  if (old) check(old, b.version);
  const id = old?.id ?? 'as-' + randomUUID();
  const pointId = old?.pointId ?? text(b.pointId, 'collection point');
  const bundleId = old?.bundleId ?? text(b.bundleId, 'bundle');
  const shelterId = old?.shelterId ?? text(b.shelterId, 'shelter');
  const volunteerId =
    old?.volunteerId ?? (action === 'offer' ? text(b.volunteerId, 'volunteer') : me.userId);
  const owner = volunteerId === me.userId;
  const system = action === 'expire' && tx.userId === 'system:expiry';
  if (action === 'code')
    allow(!owner && (old?.status === 'RESERVED' ? staff(me) : mayReceive(me, shelterId)));
  else if (action === 'offer') allow(staff(me));
  else if (action === 'receipt') allow(mayReceive(me, shelterId));
  else if (action === 'restock' || action === 'resolve') allow(staff(me));
  else if (action === 'cancel' || action === 'issue' || action === 'reroute' || action === 'return')
    allow(owner || staff(me));
  else if (!system) allow(owner && me.role !== 'shelter');

  const [bundle, point, person] = await Promise.all([
    required<Stock>(keys.bundle(pointId, bundleId)),
    required<CollectionPoint>(keys.pointMeta(pointId)),
    owner ? me : required<Person>(personKey(volunteerId)),
  ]);
  const { category, size, condition } = bundle;
  const run: Assignment = old
    ? { ...old }
    : {
        id,
        pointId,
        bundleId,
        shelterId,
        volunteerId,
        category,
        size,
        condition,
        qty: bundle.qty,
        bundleVersion: bundle.version,
        needVersion: 0,
        version: 0,
        status: 'OFFERED',
        createdAt: now,
        updatedAt: now,
      };
  const pending = run.status === 'RESERVED';
  const transit = run.status === 'IN_TRANSIT';
  const expired = run.leaseExpiresAt !== undefined && Date.parse(run.leaseExpiresAt) <= time;
  const period = Number(process.env.LEASE_MINUTES ?? point.leaseMinutes ?? 45);
  let reason: string | undefined;
  let rejectedQty: number | undefined;
  function finish(status: Assignment['status']) {
    run.status = status;
    if (status !== 'RESERVED' && status !== 'OFFERED') delete run.leaseExpiresAt;
    const next = tx.save<Assignment>(old, { ...run, ...runKey(id) });
    const details = {
      status,
      qty: run.qty,
      pointId,
      bundleId,
      shelterId: run.shelterId,
      volunteerId,
      category,
      size,
      receivedQty: run.receivedQty,
      rejectedQty,
    };
    tx.audit(id, old ? { status: old.status, shelterId: old.shelterId } : null, details, reason);
    const message = `${category.replace('_', ' ')} · ${run.qty} × ${size} · ${action} · ${status.replaceAll('_', ' ').toLowerCase()}`;
    tx.notify(volunteerId, message);
    tx.notify('staff', message);
    if ((status !== 'OFFERED' && old?.status !== 'OFFERED') || action === 'accept')
      tx.notify('shelter#' + run.shelterId, message);
    if (run.shelterId !== shelterId)
      tx.notify('shelter#' + shelterId, 'Delivery redirected · ' + category + ' × ' + run.qty);
    return { id, version: next.version, status, leaseExpiresAt: run.leaseExpiresAt, bundleId, pointId };
  }
  function changeLoad(delta: number) {
    const load = person.load + delta;
    ensure(load >= 0 && load <= person.capacity, 'Check volunteer capacity and current deliveries.');
    tx.save(person, { ...person, load });
  }
  function move(status: Stock['status'], delta = 0, quantity = bundle.qty) {
    const available = status === 'AVAILABLE';
    const next = tx.save<Stock>(bundle, {
      ...bundle,
      status,
      qty: quantity,
      assignmentId: available ? undefined : id,
      claimedBy: available ? undefined : volunteerId,
      leaseExpiresAt: status === 'RESERVED' ? run.leaseExpiresAt : undefined,
      GSI1PK: available ? 'STATUS#AVAILABLE' : undefined,
      GSI1SK: available ? [pointId, category, size, bundleId].join('#') : undefined,
    });
    run.bundleVersion = next.version;
    if (delta) {
      ensure(point.availableCount + delta >= 0, 'Stock counter mismatch. Request reconciliation.');
      tx.save(point, { ...point, availableCount: point.availableCount + delta });
    }
  }
  function reserveDemand(n: Need, delta: number, received = 0) {
    const reservedQty = (n.reservedQty ?? 0) + delta;
    ensure(
      reservedQty >= 0 && received <= n.openQty,
      'Request quantity changed. Review the allocation.',
    );
    return saveNeed(tx, n, {
      ...n,
      reservedQty,
      openQty: n.openQty - received,
      deliveredQty: (n.deliveredQty ?? 0) + received,
      requestedQty: n.requestedQty ?? n.openQty + (n.deliveredQty ?? 0),
    });
  }
  if (old?.status === 'OFFERED' && (action === 'decline' || system || action === 'cancel')) {
    if (system) ensure(expired, 'Offer is still active.');
    return finish(system ? 'EXPIRED' : action === 'cancel' ? 'CANCELLED' : 'DECLINED');
  }
  if (create || action === 'accept') {
    ensure(create || (old?.status === 'OFFERED' && !expired), 'Offer expired or unavailable.');
    ensure(
      person.available &&
        !person.suspended &&
        person.role !== 'shelter' &&
        person.capacity - person.load >= bundle.qty,
      'Volunteer unavailable or capacity exceeded.',
    );
    ensure(bundle.status === 'AVAILABLE', 'Already reserved. Choose another pickup.');
    check(bundle, old?.bundleVersion ?? b.bundleVersion);
    const need = await loadNeed(shelterId, bundle);
    check(need, old?.needVersion ?? b.needVersion);
    ensure(
      compatible(bundle, need, time),
      'No matching demand for this bundle. Review available quantities.',
    );
    run.needVersion = need.version;
    if (action === 'offer') {
      tx.guard(person);
      tx.guard(bundle);
      tx.guard(need);
      ensure(person.role === 'volunteer', 'Select an available volunteer.', 400);
      run.leaseExpiresAt = computeLeaseExpiresAt(10, time);
      return finish('OFFERED');
    }
    run.leaseExpiresAt = computeLeaseExpiresAt(period, time);
    run.needVersion = reserveDemand(need, bundle.qty).version;
    changeLoad(bundle.qty);
    move('RESERVED', -1);
    return finish('RESERVED');
  }
  ensure(
    old &&
      active(run) &&
      bundle.assignmentId === id &&
      bundle.status === run.status &&
      bundle.version === run.bundleVersion,
    'This delivery is no longer active.',
  );
  if (action === 'code') {
    ensure(
      (pending || transit) && !expired && process.env.REQUIRE_HANDOVER_CODE === 'true',
      'Verification unavailable.',
    );
    tx.guard(old);
    return (await verify(tx, run, undefined))!;
  }
  if (action === 'issue' || action === 'resolve') {
    reason = text(b.reason, 'reason', 300);
    run.issue = action === 'issue' ? reason : undefined;
    return finish(run.status);
  }
  if (action === 'restock') {
    ensure(run.status === 'RETURN_PENDING', 'Return must be requested first.');
    const rejected = qty(b.damaged ?? 0, 0, run.qty);
    rejectedQty = rejected;
    reason = text(b.reason, 'inspection result');
    changeLoad(-run.qty);
    move(
      rejected === run.qty ? 'REMOVED' : 'AVAILABLE',
      rejected === run.qty ? 0 : 1,
      run.qty - rejected,
    );
    tx.insert({
      ...key('RETURN#' + id, 'INSPECTION'),
      rejected,
      received: run.qty,
      actor: me.userId,
      at: now,
      reason,
    });
    return finish('RETURNED');
  }
  const need = await loadNeed(shelterId, bundle);
  if (action === 'cancel' || system) {
    ensure(pending && (!system || expired), 'Only an uncollected reservation can be released.');
    if (!system && !owner) reason = text(b.reason, 'cancellation reason');
    reserveDemand(need, -run.qty);
    changeLoad(-run.qty);
    move('AVAILABLE', 1);
    return finish(system ? 'EXPIRED' : 'CANCELLED');
  }
  ensure(!pending || !expired, 'Reservation expired. Refresh to find a new pickup.');
  if (action === 'extend') {
    ensure(pending, 'Only pending pickups can be extended.');
    run.leaseExpiresAt = computeLeaseExpiresAt(period, time);
    move('RESERVED');
    return finish('RESERVED');
  }
  if (action === 'return') {
    ensure(transit, 'Return is only available while transporting items.');
    reason = text(b.reason, 'reason');
    reserveDemand(need, -run.qty);
    move('RETURN_PENDING');
    return finish('RETURN_PENDING');
  }
  if (action === 'reroute') {
    ensure(transit || pending, 'Cannot redirect this delivery.');
    const target = text(b.shelterId, 'new destination');
    ensure(target !== shelterId, 'Select a different shelter.', 400);
    const destination = await loadNeed(target, bundle);
    check(destination, b.needVersion);
    ensure(compatible(bundle, destination, time), 'Alternative no longer matches.');
    reserveDemand(need, -run.qty);
    run.needVersion = reserveDemand(destination, run.qty).version;
    run.shelterId = target;
    return finish(run.status);
  }
  if (action === 'receipt') {
    ensure(run.status === 'AWAITING_RECEIPT', 'Waiting for volunteer handover.');
    const accepted = qty(b.qty, 0, Math.min(run.qty, need.openQty));
    const left = run.qty - accepted;
    if (left) reason = text(b.reason, 'reason for return');
    reserveDemand(need, -run.qty, accepted);
    changeLoad(-accepted);
    run.receivedQty = accepted;
    tx.insert({
      ...key('RECEIPT#' + id, 'META'),
      at: now,
      accepted,
      returned: left,
      reason,
      actor: me.userId,
      shelterId,
      bundleId,
    });
    if (left) {
      // Unaccepted items remain with the driver. Retain a distinct delivered lot for reconciliation.
      if (accepted) {
        const lot = 'bn-' + randomUUID();
        tx.insert({
          ...bundle,
          ...keys.bundle(pointId, lot),
          parentId: bundleId,
          bundleId: lot,
          status: 'DELIVERED',
          qty: accepted,
          version: 1,
          updatedAt: now,
        });
      }
      run.qty = left;
      move('RETURN_PENDING', 0, left);
      return finish('RETURN_PENDING');
    }
    move('DELIVERED');
    return finish('COMPLETED');
  }
  ensure(!blocked(need, time), 'Demand changed or expired. Redirect the delivery or arrange a return.');
  check(need, b.needVersion);
  // Prevent a request edit between validation and handover without modifying demand.
  tx.guard(need);
  if (process.env.REQUIRE_HANDOVER_CODE === 'true') await verify(tx, run, b.code);
  if (action === 'pickup' && pending) {
    run.pickupAt = now;
    move('IN_TRANSIT');
    return finish('IN_TRANSIT');
  }
  ensure(action === 'handover' && transit, 'Complete the previous delivery step first.');
  run.deliveredAt = now;
  move('AWAITING_RECEIPT');
  return finish('AWAITING_RECEIPT');
}
