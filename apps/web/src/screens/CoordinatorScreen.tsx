import { apiClient } from '../api/client';
import { forecast } from './forecast';
import { useState, useEffect } from 'react';
import { Title, Metrics } from './common';
import { active, blocked, pretty, stamp, URGENCY_RANK, type Actions } from './workflow';

export function CoordinatorScreen({ w, go, now }: Actions) {
  const list = w.runs.filter(active);
  const sum = (status: string) =>
    w.stock.filter((b) => b.status === status).reduce((a, b) => a + b.qty, 0);
  const discrepancies = w.points.filter(
    (p) =>
      w.stock.filter((b) => b.pointId === p.pointId && b.status === 'AVAILABLE').length !==
      p.availableCount,
  );
  const legacy = w.stock.filter((b) => b.status === 'CLAIMED');
  const issues = list.filter(
    (a) =>
      a.issue ||
      a.status === 'RETURN_PENDING' ||
      (a.leaseExpiresAt && Date.parse(a.leaseExpiresAt) < now) ||
      now - Date.parse(a.updatedAt) > 3600000 ||
      blocked(
        w.requests.find(
          (n) => n.shelterId === a.shelterId && n.category === a.category && n.size === a.size,
        ),
        now,
      ),
  );
  return (
    <>
      <Title
        title="Operations overview"
        sub="Current inventory in items · verified receipts count toward delivery totals."
      />
      <Metrics
        items={[
          ['Available', sum('AVAILABLE')],
          ['Awaiting pickup', sum('RESERVED')],
          ['In transit', sum('IN_TRANSIT')],
          ['Awaiting receipt', sum('AWAITING_RECEIPT')],
          ['Return pending', sum('RETURN_PENDING')],
          ['Delivered', sum('DELIVERED')],
        ]}
      />
      <div className="filters-bar">
        {[
          ['inventory', 'Receive donation'],
          ['requests', 'Manage requests'],
          ['find', 'Dispatch'],
          ['route', 'Active deliveries'],
        ].map(([id, label]) => (
          <button key={id} className="btn btn-primary" onClick={() => go(id)}>
            {label}
          </button>
        ))}
      </div>
      {discrepancies.map((p) => (
        <div className="banner banner-warn" key={p.pointId}>
          Check stock count at {p.name} after the next refresh.
        </div>
      ))}
      {legacy.length > 0 && (
        <p className="banner banner-warn">
          {legacy.length} legacy claims require reconciliation before dispatch.
        </p>
      )}
      <div className="grid-2">
        <section className="card">
          <h2>Open demand</h2>
          {[...w.requests]
            .filter((n) => n.openQty > 0)
            .sort((a, b) => Number(URGENCY_RANK[a.urgency]) - Number(URGENCY_RANK[b.urgency]))
            .map((n) => (
              <div className="line" key={n.PK + n.SK}>
                <strong className={n.urgency === 'CRITICAL' ? 'critical' : ''}>
                  {n.urgency} · {n.shelterName}
                </strong>
                <br />
                {n.openQty} × {pretty(n.category)} ({n.size}) · {n.reservedQty ?? 0} committed
              </div>
            ))}
        </section>
        <section className="card">
          <h2>Needs attention · {issues.length}</h2>
          <small>Includes deliveries without updates for an hour.</small>
          {issues.map((a) => (
            <div key={a.id} className="line">
              <button className="btn" onClick={() => go('route/' + a.id)}>
                {a.issue ?? pretty(a.status)} · {a.qty} × {pretty(a.category)}
              </button>
            </div>
          ))}
          <h2>Volunteer roster</h2>
          {w.people
            .filter((p) => p.role === 'volunteer')
            .map((p) => (
              <div className="line" key={p.userId}>
                <strong>{p.name}</strong> · {p.available && !p.suspended ? 'Available' : 'Offline'} ·{' '}
                {p.load}/{p.capacity} items
                <br />
                {p.area} {p.vehicle}
              </div>
            ))}
        </section>
      </div>
    </>
  );
}

export function Reports({ w, now }: Actions) {
  const [days, set] = useState(7),
    [point, select] = useState(''),
    [from, start] = useState(''),
    [to, end] = useState('');
  const min = days ? now - days * 86400000 : from ? Date.parse(from + 'T00:00:00') : 0;
  const max = days || !to ? now : Date.parse(to + 'T23:59:59.999');
  const [visible, limit] = useState(50);
  const [audit, save] = useState<typeof w.events>([]);
  const [status, show] = useState('Loading report…');
  const [snapshot, refresh] = useState(() => Date.now());
  const since = days ? snapshot - days * 86400000 : min;
  const through = days || !to ? snapshot : max;
  useEffect(() => {
    let stopped = false;
    async function load() {
      if (since > through) {
        show('Check date order.');
        return;
      }
      show('Loading report…');
      const all: typeof w.events = [];
      let cursor: string | undefined;
      do {
        const page = await apiClient.reports(since, through, cursor);
        if (stopped) return;
        all.push(...page.events);
        cursor = page.cursor;
      } while (cursor);
      save(all);
      show('');
    }
    queueMicrotask(
      () =>
        void load().catch(() => {
          if (!stopped) show('Report unavailable. Refresh to retry.');
        }),
    );
    return () => {
      stopped = true;
    };
  }, [since, through, snapshot]);
  const events = audit.filter(
    (e) =>
      Date.parse(e.createdAt) >= since &&
      Date.parse(e.createdAt) <= through &&
      (!point || e.after?.pointId === point),
  );
  const count = (...actions: string[]) => events.filter((e) => actions.includes(e.action)).length;
  const sum = (action: string, k: string) =>
    events.filter((e) => e.action === action).reduce((v, e) => v + Number(e.after?.[k] ?? 0), 0);
  const received = sum('RECEIPT', 'receivedQty');
  const receipts = events.filter((e) => e.action === 'RECEIPT');
  const elapsed = receipts.flatMap((e) => {
    const a = w.runs.find((a) => a.id === e.entityId);
    return a && a.receivedQty ? [Date.parse(e.createdAt) - Date.parse(a.createdAt)] : [];
  });
  const done = receipts.filter((e) => Number(e.after?.receivedQty) > 0).length;
  const by = (key: string) => {
    const groups = new Map<string, number>();
    for (const e of events.filter((e) => e.action === 'RECEIPT')) {
      const k = String(e.after?.[key]);
      groups.set(k, (groups.get(k) ?? 0) + Number(e.after?.receivedQty));
    }
    return [...groups].map(([id, q]) => (
      <div key={id} className="line">
        {w.people.find((p) => p.userId === id)?.name ??
          w.shelters.find((s) => s.shelterId === id)?.name ??
          id}{' '}
        · {q}
        <progress value={q} max={received || 1} />
      </div>
    ));
  };
  function download() {
    const data = [
      ['Time', 'Action', 'Actor', 'Entity', 'Details', 'Reason'],
      ...events.map((e) => [
        e.createdAt,
        e.action,
        e.actor,
        e.entityId,
        JSON.stringify(e.after),
        e.reason ?? '',
      ]),
    ];
    const csv = data
      .map((line) =>
        line
          .map(
            (v) =>
              '"' +
              String(v)
                .replace(/^[=+@-]/, "'$&")
                .replaceAll('"', '""') +
              '"',
          )
          .join(','),
      )
      .join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'blanket-run.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <>
      <Title
        title="Reports & audit"
        sub="Activity in the selected interval. Receipts count accepted items, including partial deliveries."
      />
      <button className="btn" onClick={() => refresh(Date.now())}>
        Refresh report
      </button>
      <div className="filters-bar">
        <select
          className="btn"
          aria-label="Reporting period"
          value={days}
          onChange={(e) => set(Number(e.target.value))}
        >
          {[1, 7, 30, 0].map((d) => (
            <option key={d} value={d}>
              {d ? 'Last ' + d + ' days' : 'Custom dates'}
            </option>
          ))}
        </select>
        {!days && (
          <>
            <input
              className="btn"
              type="date"
              aria-label="From"
              onChange={(e) => start(e.target.value)}
            />
            <input
              className="btn"
              type="date"
              aria-label="Through"
              onChange={(e) => end(e.target.value)}
            />
          </>
        )}
        <select
          className="btn"
          aria-label="Collection point"
          value={point}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">All locations</option>
          {w.points.map((p) => (
            <option key={p.pointId} value={p.pointId}>
              {p.name}
            </option>
          ))}
        </select>
        <button disabled={!!status} className="btn" onClick={download}>
          Export CSV
        </button>
      </div>
      {status ? (
        <p role="status">{status}</p>
      ) : (
        <>
          <Metrics
            items={[
              ['Items accepted at intake', sum('DONATION', 'accepted')],
              ['Reservations', count('RESERVE', 'ACCEPT', 'CLAIM')],
              ['Pickups', count('PICKUP')],
              ['Items received by shelters', received],
              ['Expired', count('EXPIRE', 'EXPIRE_LEASE')],
              ['Returns', count('RESTOCK')],
              ['Damaged returns', sum('RESTOCK', 'rejectedQty')],
              ['Accepted handovers', done],
              [
                'Mean time to receipt',
                elapsed.length
                  ? Math.round(elapsed.reduce((s, d) => s + d, 0) / elapsed.length / 60000) + ' min'
                  : '—',
              ],
            ]}
          />
          <div className="grid-2">
            <div className="card">
              <h2>Items by category</h2>
              {by('category')}
            </div>
            <div className="card">
              <h2>Items by shelter</h2>
              {by('shelterId')}
            </div>
            <div className="card">
              <h2>Items by volunteer</h2>
              {by('volunteerId')}
            </div>
          </div>
          {!point && (days || from) && (
            <details className="card">
              <summary>Next 7 days · demand forecast</summary>
              <p>
                Positive increases in requests per day over this interval, projected for a week. Gap
                includes unallocated demand less available stock. Check condition and location before
                dispatch.
              </p>
              {forecast(w, audit, (through - since) / 86400000).map((g) => (
                <div className="line" key={g.item}>
                  <strong>{g.item}</strong> · {g.open} open · {g.available} stocked ·{' '}
                  {g.increases ? g.expected + ' predicted' : 'no new demand observed'} · gap {g.gap}
                </div>
              ))}
            </details>
          )}
          <h2>Audit history · {events.length}</h2>
          {events.slice(0, visible).map((e) => (
            <details className="card" key={e.SK + e.PK}>
              <summary>
                {stamp(e.createdAt)} · {pretty(e.action)} · {e.actor}
              </summary>
              <p>
                {e.entityId} {e.reason}
              </p>
              <pre>{JSON.stringify({ before: e.before, after: e.after }, null, 2)}</pre>
            </details>
          ))}
          {events.length > visible && (
            <button className="btn" onClick={() => limit(visible + 50)}>
              Show more events
            </button>
          )}
        </>
      )}
    </>
  );
}
