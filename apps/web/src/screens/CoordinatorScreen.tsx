import { useCallback, useEffect, useState } from 'react';
import {
  apiClient,
  type AuditEventView,
  type BundleItem,
  type CollectionPointSummary,
  type ShelterNeedItem,
} from '../api/client';

import type { UserRole } from '../config';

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
