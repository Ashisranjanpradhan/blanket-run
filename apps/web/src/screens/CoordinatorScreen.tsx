import { useCallback, useEffect, useState } from 'react';
import {
  apiClient,
  type AuditEventView,
  type BundleItem,
  type CollectionPointSummary,
  type ShelterNeedItem,
} from '../api/client';

import type { UserRole } from '../config';
import { getAssignedDeliveries, VOLUNTEER_ROSTER } from '../data/volunteers';

const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

interface CoordinatorScreenProps {
  signedIn: boolean;
  userRole: UserRole;
  points: CollectionPointSummary[];
  needs: ShelterNeedItem[];
  onRequireSignIn: () => void;
  onNotify: (text: string, tone?: 'info' | 'warn' | 'danger') => void;
}

export function CoordinatorScreen({
  signedIn,
  userRole,
  points,
  needs,
  onRequireSignIn,
  onNotify,
}: CoordinatorScreenProps) {
  const [events, setEvents] = useState<AuditEventView[]>([]);
  const [staleBundles, setStaleBundles] = useState<Array<BundleItem & { pointName: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [manualFulfilled, setManualFulfilled] = useState<Record<string, number>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const pointBundleCalls = points.map(async (p) => {
        const res = await apiClient.listBundles(p.pointId, undefined, signedIn);
        return res.bundles.map((b) => ({ ...b, pointName: p.name }));
      });
      const [eventsRes, allPointBundles] = await Promise.all([
        signedIn ? apiClient.listEvents(50) : Promise.resolve({ events: [] }),
        Promise.all(pointBundleCalls),
      ]);

      setEvents(eventsRes.events);

      const cutoffMs = Date.now() - FORTY_EIGHT_HOURS_MS;
      const stale = allPointBundles
        .flat()
        .filter((b) => {
          if (b.status !== 'AVAILABLE') return false;
          const refTime = Date.parse(b.updatedAt || b.createdAt);
          return !Number.isNaN(refTime) && refTime <= cutoffMs;
        })
        .sort((a, b) => Date.parse(a.updatedAt || a.createdAt) - Date.parse(b.updatedAt || b.createdAt));
      setStaleBundles(stale);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load coordinator data', 'danger');
    } finally {
      setLoading(false);
    }
  }, [signedIn, points, onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const needsByCategory = needs.reduce<Record<string, number>>((acc, n) => {
    acc[n.category] = (acc[n.category] ?? 0) + n.openQty;
    return acc;
  }, {});

  const periodMs =
    reportPeriod === 'daily'
      ? 24 * 60 * 60 * 1000
      : reportPeriod === 'weekly'
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000;
  const periodCutoff = Date.now() - periodMs;
  const periodEvents = events.filter((ev) => {
    const ts = Date.parse(ev.createdAt);
    return !Number.isNaN(ts) && ts >= periodCutoff;
  });
  const actionCounts = periodEvents.reduce<Record<string, number>>((acc, ev) => {
    acc[ev.action] = (acc[ev.action] ?? 0) + 1;
    return acc;
  }, {});
  const deliveredCount = actionCounts['DELIVER_STOP'] ?? actionCounts['deliverStop'] ?? 0;
  const claimedCount = actionCounts['CLAIM_BUNDLE'] ?? actionCounts['claimBundle'] ?? 0;
  const releasedCount =
    (actionCounts['RELEASE_CLAIM'] ?? actionCounts['releaseClaim'] ?? 0) +
    (actionCounts['EXPIRE_LEASE'] ?? actionCounts['expireLeases'] ?? 0);

  return (
    <section aria-labelledby="main-heading">
      <div className="page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1}>
            Coordinator Overview &amp; Audit Trail
          </h1>
          <p className="subtitle">
            Stock totals, unclaimed stock older than 48h, open shelter demand, and immutable state-change events.
          </p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <h2 style={{ margin: '0 0 0.75rem' }}>Admin Operations Overview</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
          <div className="card" style={{ padding: '0.75rem', borderLeft: '4px solid #0284c7' }}>
            <div className="subtitle">Orders in Progress</div>
            <strong style={{ fontSize: '1.4rem', color: '#0284c7' }}>
              {getAssignedDeliveries().filter((a) => a.status === 'IN_PROGRESS').length}
            </strong>
          </div>
          <div className="card" style={{ padding: '0.75rem', borderLeft: '4px solid #dc2626' }}>
            <div className="subtitle">Open Requests (Items)</div>
            <strong style={{ fontSize: '1.4rem', color: '#dc2626' }}>
              {needs.reduce((sum, n) => sum + n.openQty, 0)}
            </strong>
          </div>
          <div className="card" style={{ padding: '0.75rem', borderLeft: '4px solid #d97706' }}>
            <div className="subtitle">Pending Pickups (Bundles)</div>
            <strong style={{ fontSize: '1.4rem', color: '#d97706' }}>
              {points.reduce((sum, p) => sum + p.availableCount, 0)}
            </strong>
          </div>
        </div>
        <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>Volunteer Roster (Availability &amp; Location Priority)</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.5rem' }}>
          {VOLUNTEER_ROSTER.map((v) => (
            <div key={v.id} style={{ padding: '0.55rem 0.75rem', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong>{v.name}</strong>
                <div className="subtitle" style={{ fontSize: '0.8rem' }}>{v.area} · {v.vehicle}</div>
              </div>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  padding: '0.2rem 0.5rem',
                  borderRadius: '999px',
                  background: v.available ? '#dcfce7' : '#fee2e2',
                  color: v.available ? '#166534' : '#991b1b',
                }}
              >
                {v.available ? 'Available' : 'Busy'}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <h2 style={{ margin: '0 0 0.5rem' }}>Manual Fulfillment (Open Orders by Criticality)</h2>
        <p className="subtitle" style={{ margin: '0 0 0.75rem' }}>
          Admins/Coordinators can manually fulfill urgent shelter requests directly from available stock.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {[...needs]
            .sort((a, b) => {
              const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 } as Record<string, number>;
              return (rank[a.urgency] ?? 3) - (rank[b.urgency] ?? 3);
            })
            .slice(0, 6)
            .map((need) => {
              const key = `${need.shelterId}-${need.category}-${need.size}`;
              const fulfilled = manualFulfilled[key] ?? 0;
              const remaining = Math.max(0, need.openQty - fulfilled);
              return (
                <div
                  key={key}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                    padding: '0.6rem 0.75rem',
                    background: '#f8fafc',
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  <div>
                    <strong style={{ textTransform: 'capitalize' }}>
                      {need.category.replace('_', ' ')} ({need.size})
                    </strong>{' '}
                    · <span className="subtitle">{need.shelterName}</span> ·{' '}
                    <span
                      style={{
                        fontWeight: 700,
                        color: need.urgency === 'HIGH' ? '#dc2626' : need.urgency === 'MEDIUM' ? '#d97706' : '#16a34a',
                      }}
                    >
                      {need.urgency.toUpperCase()}
                    </span>
                  </div>
                  <div className="btn-group" style={{ alignItems: 'center', gap: '0.5rem' }}>
                    <span>
                      Remaining: <strong>{remaining}</strong>
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={remaining <= 0}
                      onClick={() => {
                        setManualFulfilled((prev) => ({
                          ...prev,
                          [key]: (prev[key] ?? 0) + 1,
                        }));
                        onNotify(
                          `Manually fulfilled 1 × ${need.category} (${need.size}) for ${need.shelterName}.`,
                          'info',
                        );
                      }}
                    >
                      {remaining <= 0 ? 'Fulfilled' : 'Manual Fulfill (-1)'}
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.5rem' }}>
          <div>
            <h2 style={{ margin: 0 }}>Work Summary Report</h2>
            <p className="subtitle" style={{ margin: '0.2rem 0 0' }}>
              {periodEvents.length === 0
                ? 'No volunteer activity recorded in this period yet.'
                : `Volunteers completed ${deliveredCount} delivery(s) and claimed ${claimedCount} pickup(s).`}
            </p>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600 }}>
            Timeframe:
            <select
              aria-label="Statistical report period"
              value={reportPeriod}
              onChange={(e) => setReportPeriod(e.target.value as 'daily' | 'weekly' | 'monthly')}
              style={{ padding: '0.35rem 0.6rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}
            >
              <option value="daily">Today (Last 24h)</option>
              <option value="weekly">This Week (Last 7 days)</option>
              <option value="monthly">This Month (Last 30 days)</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
          <div className="card" style={{ padding: '0.75rem', borderLeft: '4px solid #0f172a' }}>
            <div className="subtitle">Total Activity</div>
            <strong style={{ fontSize: '1.4rem' }}>{periodEvents.length}</strong>
          </div>
          <div className="card" style={{ padding: '0.75rem', borderLeft: '4px solid #0284c7' }}>
            <div className="subtitle">Pickups Claimed</div>
            <strong style={{ fontSize: '1.4rem', color: '#0284c7' }}>{claimedCount}</strong>
          </div>
          <div className="card" style={{ padding: '0.75rem', borderLeft: '4px solid #16a34a' }}>
            <div className="subtitle">Deliveries Done</div>
            <strong style={{ fontSize: '1.4rem', color: '#16a34a' }}>{deliveredCount}</strong>
          </div>
          <div className="card" style={{ padding: '0.75rem', borderLeft: '4px solid #d97706' }}>
            <div className="subtitle">Returned / Expired</div>
            <strong style={{ fontSize: '1.4rem', color: '#d97706' }}>{releasedCount}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          {[
            { label: 'Deliveries Completed', count: deliveredCount, color: '#16a34a' },
            { label: 'Pickups Claimed', count: claimedCount, color: '#0284c7' },
            { label: 'Returned or Expired', count: releasedCount, color: '#d97706' },
          ].map((row) => {
            const maxVal = Math.max(1, deliveredCount, claimedCount, releasedCount);
            const pct = Math.round((row.count / maxVal) * 100);
            return (
              <div key={row.label}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.2rem' }}>
                  <span>{row.label}</span>
                  <strong>{row.count}</strong>
                </div>
                <div style={{ width: '100%', height: '10px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${row.count === 0 ? 0 : Math.max(6, pct)}%`,
                      height: '100%',
                      background: row.color,
                      borderRadius: '999px',
                      transition: 'width 0.3s ease',
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div style={{ display: 'none' }}>
        <button type="button" className="btn" onClick={() => void loadData()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh overview'}
        </button>
      </div>

      {signedIn && (
        <div className={userRole === 'volunteer' ? 'banner banner-info' : 'banner banner-warn'} style={{ marginBottom: '1rem' }}>
          {userRole === 'volunteer' ? (
            <span>
              Signed in as <strong>VOLUNTEER</strong>: you see your own activity and system lease expirations. Global audit trail and force-release require <strong>COORDINATOR</strong> or <strong>ADMIN</strong> role.
            </span>
          ) : (
            <span>
              Signed in as <strong>{userRole.toUpperCase()}</strong>: full global audit trail enabled. You can also force-release stranded claims from any Collection Point screen.
            </span>
          )}
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: '1.5rem' }}>
        <article className="card">
          <h2>Available Bundles by Point</h2>
          <ul>
            {points.map((p) => (
              <li key={p.pointId}>
                <strong>{p.name}:</strong> {p.availableCount} available
              </li>
            ))}
          </ul>
        </article>
        <article className="card">
          <h2>Open Needed Items by Category</h2>
          <ul>
            {Object.entries(needsByCategory).map(([category, qty]) => (
              <li key={category} style={{ textTransform: 'capitalize' }}>
                <strong>{category.replace('_', ' ')}:</strong> {qty} items needed
              </li>
            ))}
          </ul>
        </article>
      </div>

      <article className="card" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <h2 style={{ margin: 0 }}>Unclaimed Bundles Older Than 48 Hours</h2>
          <span className={staleBundles.length > 0 ? 'badge badge-warn' : 'badge badge-ok'}>
            {staleBundles.length} older than 48h
          </span>
        </div>
        {staleBundles.length === 0 ? (
          <p className="subtitle" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
            All available bundles were updated within the last 48 hours.
          </p>
        ) : (
          <ul style={{ marginTop: '0.5rem', marginBottom: 0 }}>
            {staleBundles.map((b) => (
              <li key={b.bundleId}>
                <strong>{b.bundleId}</strong> at {b.pointName}: {b.qty} × {b.category.replace('_', ' ')} ({b.size}) — available since{' '}
                {new Date(b.updatedAt || b.createdAt).toLocaleString()}
              </li>
            ))}
          </ul>
        )}
      </article>

      {!signedIn ? (
        <div className="card">
          <p className="subtitle">Sign in to inspect the DynamoDB audit event log.</p>
          <button type="button" className="btn btn-primary" onClick={onRequireSignIn}>
            Sign in
          </button>
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="event-log-caption"
          className="table-wrapper responsive-table"
        >
          <table>
            <caption id="event-log-caption">Recent Audit Events</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Entity</th>
                <th scope="col">Action</th>
                <th scope="col">Actor</th>
                <th scope="col">Transition</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr>
                  <td colSpan={5} data-label="Status">
                    No audit events recorded yet.
                  </td>
                </tr>
              ) : (
                events.map((ev, idx) => (
                  <tr key={`${ev.createdAt}-${ev.entityId}-${idx}`}>
                    <th scope="row">{new Date(ev.createdAt).toLocaleString()}</th>
                    <td data-label="Entity">{ev.entityId}</td>
                    <td data-label="Action">{ev.action}</td>
                    <td data-label="Actor">{ev.actor}</td>
                    <td data-label="Transition">
                      <code>{JSON.stringify(ev.after ?? {})}</code>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
