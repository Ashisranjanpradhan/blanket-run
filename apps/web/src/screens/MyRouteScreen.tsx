import { Trip } from './Trip';
import { visits } from './planning';
import { apiClient } from '../api/client';
import { useState } from 'react';
import { Title, Directions, Form, Field } from './common';
import {
  active,
  blocked,
  compatible,
  remaining,
  distance,
  pretty,
  stamp,
  URGENCY_RANK,
  type Actions,
  type Assignment,
  type Stock,
  type Need,
  type Person,
} from './workflow';
import { UrgencyBadge } from '../components/NeedConflictDialog';

export function Opportunities({ w, act, go, now, ops, filter }: Actions & { filter?: string }) {
  const [search, set] = useState('');
  const options = w.requests
    .flatMap((n) =>
      w.stock
        .filter(
          (b) =>
            b.status === 'AVAILABLE' &&
            compatible(b, n, now) &&
            (!filter ||
              [b.bundleId, n.shelterId, [n.shelterId, n.category, n.size].join('~')].includes(filter)),
        )
        .map((b) => ({
          b,
          n,
          p: w.points.find((p) => p.pointId === b.pointId)!,
          s: w.shelters.find((s) => s.shelterId === n.shelterId)!,
        })),
    )
    .filter(
      (x) =>
        x.p &&
        x.s &&
        [x.p.name, x.s.name, x.b.category, x.b.size, x.b.bundleId]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
  function approach(v: Person, p: { lat: number; lng: number }) {
    return v.location && now - Date.parse(v.location.at) < 3600000 ? distance(v.location, p) : undefined;
  }
  options.sort(
    (a, b) =>
      Number(URGENCY_RANK[a.n.urgency]) - Number(URGENCY_RANK[b.n.urgency]) ||
      (a.n.deadline ?? 'z').localeCompare(b.n.deadline ?? 'z') ||
      (approach(w.me, a.p) ?? 0) + distance(a.p, a.s) - (approach(w.me, b.p) ?? 0) - distance(b.p, b.s),
  );
  function choice(b: Stock, n: Need) {
    return {
      bundleId: b.bundleId,
      pointId: b.pointId,
      bundleVersion: b.version,
      shelterId: n.shelterId,
      needVersion: n.version,
    };
  }
  return (
    <>
      <Title
        title={ops ? 'Dispatch deliveries' : 'Find a delivery'}
        sub="Matched by item, size, condition and remaining demand. Check opening hours before accepting."
      />
      <div className="filters-bar">
        <input
          className="btn"
          type="search"
          aria-label="Search matches"
          placeholder="Search items or locations"
          value={search}
          onChange={(e) => set(e.target.value)}
        />
        {filter && (
          <button className="btn" onClick={() => go('find')}>
            Clear location or bundle filter
          </button>
        )}
      </div>
      {!options.length && (
        <p className="card">
          No compatible open requests for this selection. Try another bundle or check again later.
        </p>
      )}
      <div className="grid-2">
        {options.map(({ b, n, p, s }) => {
          const eligible = w.people
            .filter(
              (v) =>
                v.role === 'volunteer' && v.available && !v.suspended && v.capacity - v.load >= b.qty,
            )
            .sort(
              (x, y) => (approach(x, p) ?? Infinity) - (approach(y, p) ?? Infinity) || x.load - y.load,
            );
          const fits = w.me.available && w.me.capacity - w.me.load >= b.qty;
          return (
            <article className="card opportunity" key={b.bundleId + n.shelterId}>
              <div className="meta-row">
                <UrgencyBadge urgency={n.urgency} />
                {n.deadline && <span>Due {stamp(n.deadline)}</span>}
                <span>{remaining(n)} needed</span>
              </div>
              <h2>
                {b.qty} × {pretty(b.category)} · {b.size}
              </h2>
              <small>
                {b.condition} · {b.bundleId}
              </small>
              <div className="journey">
                <b>{p.name}</b>
                <span>
                  {p.address} · {p.hours}
                </span>
                <b>{s.name}</b>
                <span>
                  {s.address} · {s.hours}
                </span>
              </div>
              <p className="subtitle">
                {distance(p, s).toFixed(1)} km straight line · {p.leaseMinutes} min to collect
              </p>
              <div className="btn-group">
                <button
                  className="btn btn-primary"
                  disabled={!fits}
                  onClick={() => void act('reserve', choice(b, n), 'route')}
                >
                  {fits
                    ? ops
                      ? 'Handle personally'
                      : 'Accept delivery'
                    : 'Unavailable or over capacity'}
                </button>
                <Directions site={p} />
              </div>
              {ops && (
                <details>
                  <summary>Offer to a volunteer</summary>
                  {eligible.length ? (
                    <Form
                      submit="Send 10-minute offer"
                      save={(f) =>
                        act('offer', { ...choice(b, n), volunteerId: f.volunteerId }, 'route')
                      }
                    >
                      <Field
                        name="volunteerId"
                        label="Eligible volunteers"
                        options={eligible.map((v) => [
                          v.userId,
                          [
                            v.name,
                            v.vehicle,
                            v.area,
                            approach(v, p)?.toFixed(1) && approach(v, p)?.toFixed(1) + ' km',
                          ]
                            .filter(Boolean)
                            .join(' · '),
                        ])}
                      />
                    </Form>
                  ) : (
                    <p>No available volunteers with capacity.</p>
                  )}
                </details>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}

export function MyRouteScreen(props: Actions & { history?: boolean; filter?: string }) {
  const { w, ops, history, go, filter } = props;
  const list = w.runs
    .filter(
      (a) =>
        (!filter || a.id === filter) &&
        (history ? !active(a) && a.status !== 'OFFERED' : active(a) || a.status === 'OFFERED'),
    )
    .sort((a, b) =>
      history
        ? b.updatedAt.localeCompare(a.updatedAt)
        : Number(!a.issue) - Number(!b.issue) ||
          (a.leaseExpiresAt ?? 'z').localeCompare(b.leaseExpiresAt ?? 'z'),
    );
  return (
    <>
      <Title
        title={
          history
            ? 'Delivery history'
            : ops
              ? 'Active deliveries'
              : w.me.role === 'shelter'
                ? 'Incoming deliveries'
                : 'My deliveries'
        }
        sub={
          history
            ? 'Completed, cancelled and expired work.'
            : 'Confirm each handover. Only uncollected reservations expire.'
        }
      />
      {!history && (
        <Trip
          key={
            filter +
            ':' +
            list.map((a) => a.id + a.version).join() +
            w.requests.map((n) => n.version).join() +
            w.me.version
          }
          stops={visits({ ...w, runs: list }, props.now)}
          origin={
            w.me.location && props.now - Date.parse(w.me.location.at) < 3600000
              ? w.me.location
              : undefined
          }
          now={props.now}
        />
      )}
      {filter && (
        <button className="btn" onClick={() => go('route')}>
          All deliveries
        </button>
      )}
      {!list.length && (
        <div className="card">
          No deliveries to show.{' '}
          {w.me.role !== 'shelter' && (
            <button className="btn btn-primary" onClick={() => go('find')}>
              Find deliveries
            </button>
          )}
        </div>
      )}
      <div className="grid-2">
        {list.map((a) => (
          <Delivery {...props} a={a} key={a.id + a.version} />
        ))}
      </div>
    </>
  );
}

function Delivery({ w, act, ops, now, a }: Actions & { a: Assignment }) {
  const [code, setCode] = useState('');
  const [issued, show] = useState('');
  async function issue() {
    try {
      const r = await apiClient.action('code', { id: a.id, version: a.version }, crypto.randomUUID());
      show(String(r.code) + ' · expires ' + stamp(new Date(Number(r.expiresAt) * 1000).toISOString()));
    } catch (e) {
      show(e instanceof Error ? e.message : 'Please retry');
    }
  }
  const owner = w.me.userId === a.volunteerId;
  const p = w.points.find((p) => p.pointId === a.pointId),
    s = w.shelters.find((s) => s.shelterId === a.shelterId);
  const need = w.requests.find(
    (n) => n.category === a.category && n.size === a.size && n.shelterId === a.shelterId,
  );
  const send = (action: string, data: Record<string, unknown> = {}) =>
    act(action, { id: a.id, version: a.version, ...data });
  const pre = a.status === 'RESERVED',
    driving = a.status === 'IN_TRANSIT',
    offer = a.status === 'OFFERED',
    waiting = a.status === 'AWAITING_RECEIPT',
    returning = a.status === 'RETURN_PENDING';
  const ms = a.leaseExpiresAt ? Date.parse(a.leaseExpiresAt) - now : Infinity;
  const alternatives = w.requests.filter((n) => n.shelterId !== a.shelterId && compatible(a, n, now));
  const changed = blocked(need, now);
  const target = pre || returning || offer ? p : s;
  return (
    <article className="card">
      <div className="meta-row">
        <span className="badge badge-neutral">{pretty(a.status)}</span>
        <small>{w.people.find((v) => v.userId === a.volunteerId)?.name}</small>
      </div>
      <h2>
        {a.qty} × {pretty(a.category)} · {a.size}
      </h2>
      <small>{a.bundleId}</small>
      {owner && active(a) && (
        <a className="btn" href={'#route/' + a.id}>
          Open delivery
        </a>
      )}
      <p>
        <strong>
          {p?.name} → {s?.name}
        </strong>
      </p>
      {a.receivedQty !== undefined && (
        <p>
          {a.receivedQty} accepted {returning && '· return remaining quantity above'}
        </p>
      )}
      {a.issue && <p className="banner banner-danger">{a.issue}</p>}
      {(active(a) || offer) && (
        <>
          {target && (
            <p>
              {target.address} · {target.hours}
            </p>
          )}
          {w.verification &&
            (pre || driving) &&
            (owner ? (
              <label className="field">
                Enter the six-digit code from {pre ? 'the collection point' : 'the receiving shelter'}
                <input
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
            ) : (
              (ops || (driving && w.me.role === 'shelter')) && (
                <p>
                  <button className="btn" onClick={() => void issue()}>
                    Issue confirmation code
                  </button>{' '}
                  <strong>{issued}</strong>
                </p>
              )
            ))}
          {owner && target && <Directions site={target} />}
          {s?.contact && <p>Receiving contact · {s.contact}</p>}
          {need && (
            <p>
              {need.openQty} outstanding · {need.reservedQty ?? 0} committed{' '}
              {need.deadline && ' · due ' + stamp(need.deadline)}
              <br />
              {need.instructions}
            </p>
          )}
          {a.leaseExpiresAt && (
            <p className={ms <= 600000 ? 'banner banner-warn' : 'subtitle'}>
              {ms > 0
                ? `${offer ? 'Accept' : 'Pick up'} by ${stamp(a.leaseExpiresAt)} · ${Math.ceil(ms / 60000)} min left`
                : 'Expired · waiting for release'}
            </p>
          )}
          {(pre || driving) && changed && (
            <p role="alert" className="banner banner-warn">
              Demand changed. Redirect this delivery or{' '}
              {pre ? 'cancel the reservation.' : 'return the supplies.'}
            </p>
          )}
          <div className="btn-group">
            {owner && offer && (
              <>
                <button
                  className="btn btn-primary"
                  disabled={ms <= 0}
                  onClick={() => void send('accept')}
                >
                  Accept offer
                </button>
                <button className="btn" onClick={() => void send('decline')}>
                  Decline
                </button>
              </>
            )}
            {owner && pre && ms > 0 && (
              <>
                <button
                  className="btn btn-primary"
                  disabled={changed}
                  onClick={() => void send('pickup', { needVersion: need?.version, code })}
                >
                  Confirm pickup
                </button>
                <button className="btn" onClick={() => void send('extend')}>
                  Request more time
                </button>
              </>
            )}
            {owner && driving && (
              <button
                className="btn btn-primary"
                disabled={changed}
                onClick={() => void send('handover', { needVersion: need?.version, code })}
              >
                Confirm handover
              </button>
            )}
            {owner && pre && (
              <button
                className="btn"
                onClick={() => {
                  if (confirm('Release this uncollected bundle?')) void send('cancel');
                }}
              >
                Cancel reservation
              </button>
            )}
          </div>
          {ops && !owner && (pre || offer) && (
            <Reason label="Cancel reservation" save={(reason) => send('cancel', { reason })} />
          )}
          {(owner || ops) && (pre || driving) && (
            <details open={changed}>
              <summary>Redirect delivery</summary>
              {alternatives.map((n) => (
                <button
                  key={n.shelterId}
                  className="btn"
                  onClick={() =>
                    void send('reroute', { shelterId: n.shelterId, needVersion: n.version })
                  }
                >
                  {n.shelterName} · {remaining(n)} needed
                </button>
              ))}
              {!alternatives.length && <p>No matching destinations currently available.</p>}
            </details>
          )}
          {driving && (owner || ops) && (
            <Reason label="Arrange return" save={(reason) => send('return', { reason })} />
          )}
          {waiting && (ops || w.me.role === 'shelter') && (
            <Form
              submit="Confirm receipt"
              save={(v) => send('receipt', { qty: Number(v.qty), reason: v.reason })}
            >
              <Field
                label="Accepted items"
                name="qty"
                type="number"
                value={Math.min(a.qty, need?.openQty ?? 0)}
                min={0}
                max={Math.min(a.qty, need?.openQty ?? 0)}
              />
              <Field label="Reason if partial or rejected" name="reason" optional />
            </Form>
          )}
          {returning && ops && (
            <Form
              submit="Confirm physical return"
              save={(v) => send('restock', { damaged: Number(v.damaged), reason: v.reason })}
            >
              <Field label="Damaged items" name="damaged" value={0} type="number" min={0} max={a.qty} />
              <Field name="reason" label="Inspection notes" />
            </Form>
          )}
          {!offer && (owner || ops) && (
            <Reason
              label={ops && a.issue ? 'Resolve issue' : 'Report issue'}
              save={(reason) => send(ops && a.issue ? 'resolve' : 'issue', { reason })}
            />
          )}
        </>
      )}
      <small>
        {stamp(a.updatedAt)} · {a.id}
      </small>
    </article>
  );
}
function Reason({ label, save }: { label: string; save: (reason: string) => Promise<boolean> }) {
  return (
    <details>
      <summary>{label}</summary>
      <Form submit={label} save={(v) => save(v.reason)}>
        <Field name="reason" label="Reason" />
      </Form>
    </details>
  );
}
