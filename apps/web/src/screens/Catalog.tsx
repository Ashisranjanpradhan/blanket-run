import { useState } from 'react';
import { Form, Field, Title, Metrics } from './common';
import {
  stamp,
  pretty,
  remaining,
  requestKey,
  CATEGORIES,
  CONDITIONS,
  SIZES,
  URGENCY_LEVELS,
  URGENCY_RANK,
  type Actions,
  type Need,
} from './workflow';
import { UrgencyBadge } from '../components/NeedConflictDialog';

function Items() {
  return (
    <>
      <Field name="category" label="Category" options={CATEGORIES} />
      <Field name="size" label="Size" options={SIZES} value="ONE_SIZE" />
    </>
  );
}
export function Inventory({ w, act, now, go }: Actions) {
  const [filter, set] = useState('');
  const available = w.stock.filter((b) => b.status === 'AVAILABLE');
  const list = available.filter((b) =>
    [b.category, b.size, b.bundleId, w.points.find((p) => p.pointId === b.pointId)?.name]
      .join(' ')
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  return (
    <>
      <Title
        title="Inventory"
        sub="Inspect one category and size at a time. Each receipt publishes up to 95 bundles."
      />
      <Metrics
        items={[
          ['Available bundles', available.length],
          ['Available items', available.reduce((v, b) => v + b.qty, 0)],
          [
            'Available over 48 hours',
            available.filter((b) => now - Date.parse(b.updatedAt) >= 172800000).length,
          ],
        ]}
      />
      <section className="card">
        <h2>Receive donation</h2>
        <Form
          submit="Publish stock"
          save={(v) =>
            act('donation', {
              ...v,
              received: Number(v.received),
              accepted: Number(v.accepted),
              bundleSize: Number(v.bundleSize),
            })
          }
        >
          <Field
            label="Collection point"
            name="pointId"
            options={w.points.map((p) => [p.pointId, p.name])}
          />
          <Items />
          <Field label="Condition" name="condition" options={CONDITIONS} />
          <Field name="received" label="Items received" type="number" min={1} />
          <Field name="accepted" label="Items accepted" type="number" min={0} />
          <Field name="bundleSize" label="Items per bundle" type="number" min={1} max={100} value={10} />
        </Form>
      </section>
      <h2>Available stock</h2>
      <input
        className="btn"
        type="search"
        placeholder="Search stock"
        aria-label="Search available stock"
        onChange={(e) => set(e.target.value)}
      />
      {list.map((b) => (
        <details className="card" key={b.bundleId + b.version}>
          <summary>
            {b.qty} × {pretty(b.category)} · {b.size} · {b.condition} ·{' '}
            {w.points.find((p) => p.pointId === b.pointId)?.name}{' '}
            {now - Date.parse(b.updatedAt) >= 172800000 && ' · Over 48h'}
          </summary>
          <p>
            {b.bundleId} · Updated {stamp(b.updatedAt)}
          </p>
          <button className="btn" onClick={() => go('find/' + b.bundleId)}>
            Match with requests
          </button>
          <Form
            submit="Apply change"
            save={(v) =>
              act(v.op, {
                pointId: b.pointId,
                bundleId: b.bundleId,
                version: b.version,
                qty: Number(v.qty),
                reason: v.reason,
              })
            }
          >
            <Field
              name="op"
              label="Operation"
              options={[
                ['split', 'Separate a smaller bundle'],
                ['adjust', 'Remove unusable items'],
              ]}
            />
            <Field name="qty" label="Items to separate or remove" type="number" min={1} max={b.qty} />
            <Field name="reason" label="Reason for removal" optional />
          </Form>
        </details>
      ))}
    </>
  );
}

function RequestForm({ props, n }: { props: Actions; n?: Need }) {
  const { w, act, ops } = props;
  const date = n?.deadline ? new Date(n.deadline) : null;
  const local = date
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    : '';
  return (
    <Form
      submit={n ? 'Save request' : 'Publish request'}
      save={(v) =>
        act('request', {
          ...v,
          shelterId: n?.shelterId ?? v.shelterId,
          category: n?.category ?? v.category,
          size: n?.size ?? v.size,
          version: n?.version ?? 0,
          requestedQty: Number(v.requestedQty),
          deadline: v.deadline ? new Date(v.deadline).toISOString() : undefined,
          partial: v.partial === 'yes',
        })
      }
    >
      {!n && (
        <>
          <Field
            name="shelterId"
            label="Shelter"
            options={w.shelters
              .filter((s) => ops || s.shelterId === w.me.shelterId)
              .map((s) => [s.shelterId, s.name])}
          />
          <Items />
        </>
      )}
      <Field
        name="requestedQty"
        label="Total requested including receipts"
        type="number"
        min={(n?.deliveredQty ?? 0) + 1}
        value={n?.requestedQty ?? n?.openQty}
      />
      <Field name="urgency" label="Urgency" options={URGENCY_LEVELS} value={n?.urgency ?? 'MEDIUM'} />
      <Field
        name="minCondition"
        label="Minimum condition"
        options={CONDITIONS}
        value={n?.minCondition ?? 'fair'}
      />
      <Field
        name="partial"
        label="Allow partial deliveries"
        options={['yes', 'no']}
        value={n?.partial === false ? 'no' : 'yes'}
      />
      <Field
        name="deadline"
        type="datetime-local"
        label="Required by (local time)"
        optional
        value={local}
      />
      <Field name="instructions" label="Receiving instructions" optional value={n?.instructions} />
    </Form>
  );
}
export function Requests(props: Actions) {
  const { w, act, ops, go, now } = props;
  const list = [...w.requests].sort(
    (a, b) =>
      Number(!a.openQty) - Number(!b.openQty) ||
      Number(URGENCY_RANK[a.urgency]) - Number(URGENCY_RANK[b.urgency]) ||
      (a.deadline ?? 'z').localeCompare(b.deadline ?? 'z'),
  );
  return (
    <>
      <Title
        title={ops ? 'Shelter requests' : 'My requirements'}
        sub="One request per shelter, category and size. Edit the total to change or reopen an existing request."
      />
      {!ops && !w.me.shelterId ? (
        <p>Ask your administrator to link your shelter.</p>
      ) : (
        <details className="card">
          <summary>New request</summary>
          <RequestForm props={props} />
        </details>
      )}
      <div className="grid-2">
        {list.map((n) => (
          <article key={requestKey(n) + n.version} className="card">
            <div className="meta-row">
              <UrgencyBadge urgency={n.urgency} />
              {n.shelterName}
            </div>
            <h2>
              {pretty(n.category)} · {n.size}
            </h2>
            <p>
              {n.closed ? 'Closed' : !n.openQty ? 'Fulfilled' : n.openQty + ' outstanding'} ·{' '}
              {n.deliveredQty ?? 0} accepted · {n.reservedQty ?? 0} committed · {remaining(n)} to
              allocate
            </p>
            {n.deadline && <p>Due {stamp(n.deadline)}</p>}
            {(n.openQty < (n.reservedQty ?? 0) ||
              (n.deadline && Date.parse(n.deadline) < now && n.openQty > 0)) && (
              <p className="banner banner-danger">Review outstanding commitments and deadline.</p>
            )}
            <div className="btn-group">
              {ops && n.openQty > 0 && (
                <button
                  className="btn"
                  onClick={() => go('find/' + [n.shelterId, n.category, n.size].join('~'))}
                >
                  Dispatch
                </button>
              )}
              {!!n.reservedQty && (
                <button className="btn" onClick={() => go('route')}>
                  Incoming deliveries
                </button>
              )}
              {!!n.openQty && (
                <button
                  className="btn"
                  onClick={() => {
                    if (confirm('Close demand? Active deliveries will need review.'))
                      void act('request', { ...n, closed: true });
                  }}
                >
                  Close request
                </button>
              )}
            </div>
            <details>
              <summary>{n.openQty ? 'Edit requirement' : 'Reopen requirement'}</summary>
              <RequestForm props={props} n={n} />
            </details>
          </article>
        ))}
      </div>
    </>
  );
}

export function Locations({ w, act }: Actions) {
  return (
    <>
      <Title
        title="Locations"
        sub="Register verified locations and update operating hours or contacts."
      />
      {(['point', 'shelter'] as const).map((kind) => {
        const all = kind === 'point' ? w.points : w.shelters;
        return (
          <section key={kind}>
            <h2>{kind === 'point' ? 'Collection points' : 'Shelters'}</h2>
            {[undefined, ...all].map((x) => {
              const id = x && ('pointId' in x ? x.pointId : x.shelterId);
              const version = (x as { version?: number })?.version ?? 0;
              return (
                <details className="card" key={(id ?? 'create') + version}>
                  <summary>{x?.name ?? 'Register ' + kind}</summary>
                  <Form
                    submit="Save location"
                    save={(v) =>
                      act(kind, {
                        ...v,
                        id,
                        version,
                        lat: Number(v.lat),
                        lng: Number(v.lng),
                        leaseMinutes: Number(v.leaseMinutes ?? 45),
                      })
                    }
                  >
                    <Field name="name" label="Name" value={x?.name} />
                    <Field name="address" label="Address" value={x?.address} />
                    <Field name="hours" label="Hours" value={x?.hours} />
                    <Field name="lat" label="Latitude" type="number" min={-90} max={90} value={x?.lat} />
                    <Field
                      name="lng"
                      label="Longitude"
                      type="number"
                      min={-180}
                      max={180}
                      value={x?.lng}
                    />
                    {kind === 'point' ? (
                      <Field
                        name="leaseMinutes"
                        label="Pickup minutes"
                        type="number"
                        min={1}
                        max={240}
                        value={x && 'leaseMinutes' in x ? x.leaseMinutes : 45}
                      />
                    ) : (
                      <Field
                        name="contact"
                        label="Receiving contact"
                        value={x && 'contact' in x ? x.contact : ''}
                      />
                    )}
                  </Form>
                </details>
              );
            })}
          </section>
        );
      })}
    </>
  );
}

export function Profile({ w, act }: Actions) {
  const p = w.me;
  const [location, set] = useState(p.location),
    [message, m] = useState('');
  return (
    <>
      <Title title="Profile" sub={p.role + ' · ' + p.userId} />
      <section className="card">
        {p.role === 'volunteer' && (
          <>
            <p>
              {location
                ? 'Saving shares this one-time position with dispatch.'
                : 'Location sharing off.'}
            </p>
            <button
              className="btn"
              onClick={() =>
                navigator.geolocation?.getCurrentPosition(
                  (x) => {
                    set({
                      lat: x.coords.latitude,
                      lng: x.coords.longitude,
                      at: new Date().toISOString(),
                    });
                    m('');
                  },
                  () => m('Location unavailable. You can still accept deliveries.'),
                )
              }
            >
              Use current position
            </button>
            <button className="btn" onClick={() => set(undefined)}>
              Clear position
            </button>
            {message}
          </>
        )}
        <Form
          submit="Save profile"
          save={(v) =>
            act('profile', {
              ...v,
              version: p.version,
              capacity: Number(v.capacity),
              available: v.available === 'yes',
              share: !!location,
              lat: location?.lat,
              lng: location?.lng,
            })
          }
        >
          <Field name="name" label="Display name" value={p.name} />
          <Field name="area" label="Service area" optional value={p.area} />
          <Field name="vehicle" label="Vehicle" optional value={p.vehicle} />
          <Field name="capacity" label="Capacity in items" value={p.capacity} type="number" min={1} />
          <Field
            name="available"
            label="Available"
            value={p.available ? 'yes' : 'no'}
            options={['yes', 'no']}
          />
        </Form>
      </section>
    </>
  );
}
export function Users({ w, act }: Actions) {
  return (
    <>
      <Title
        title="User access"
        sub="Accounts appear after first sign-in. Verify membership before granting access."
      />
      {w.people.map((p) => (
        <details className="card" key={p.userId + p.version}>
          <summary>
            {p.name} · {p.role} {p.suspended && ' · suspended'}
          </summary>
          <p>{p.userId}</p>
          {p.role !== 'admin' && (
            <Form
              submit="Update access"
              save={(v) =>
                act('access', {
                  ...v,
                  userId: p.userId,
                  version: p.version,
                  suspended: v.status === 'suspended',
                })
              }
            >
              <Field
                name="role"
                label="Role"
                value={p.role}
                options={['volunteer', 'shelter', 'coordinator']}
              />
              <Field
                name="shelterId"
                label="Shelter membership"
                value={p.shelterId}
                optional
                options={[
                  ['', 'Choose for shelter accounts'],
                  ...w.shelters.map((s) => [s.shelterId, s.name] as [string, string]),
                ]}
              />
              <Field
                name="status"
                label="Access"
                options={['active', 'suspended']}
                value={p.suspended ? 'suspended' : 'active'}
              />
            </Form>
          )}
        </details>
      ))}
    </>
  );
}
