import { useCallback, useEffect, useState } from 'react';
import {
  apiClient,
  type AuditEventView,
  type CollectionPointSummary,
  type ShelterNeedItem,
} from '../api/client';

interface CoordinatorScreenProps {
  signedIn: boolean;
  points: CollectionPointSummary[];
  needs: ShelterNeedItem[];
  onRequireSignIn: () => void;
  onNotify: (text: string, tone?: 'info' | 'warn' | 'danger') => void;
}

export function CoordinatorScreen({
  signedIn,
  points,
  needs,
  onRequireSignIn,
  onNotify,
}: CoordinatorScreenProps) {
  const [events, setEvents] = useState<AuditEventView[]>([]);
  const [loading, setLoading] = useState(false);

  const loadEvents = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    try {
      const res = await apiClient.listEvents(50);
      setEvents(res.events);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load audit log', 'danger');
    } finally {
      setLoading(false);
    }
  }, [signedIn, onNotify]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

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
            Stock totals, open shelter demand by category, and immutable state-change events.
          </p>
        </div>
        {signedIn && (
          <button type="button" className="btn" onClick={() => void loadEvents()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh audit log'}
          </button>
        )}
      </div>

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
