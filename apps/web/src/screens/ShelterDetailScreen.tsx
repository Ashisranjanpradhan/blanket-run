import { type ShelterSummary, type ShelterNeedItem } from '../api/client';
import { UrgencyBadge } from '../components/NeedConflictDialog';
import { Title, Directions } from './common';
import { pretty, stamp } from './workflow';
export function ShelterDetailScreen({
  shelter,
  needs,
  find,
  back,
}: {
  shelter: ShelterSummary;
  needs: ShelterNeedItem[];
  find: () => void;
  back: () => void;
}) {
  return (
    <>
      <button className="btn" onClick={back}>
        ← Overview
      </button>
      <Title title={shelter.name} sub={shelter.address + ' · ' + shelter.hours} />
      <div className="filters-bar">
        <Directions site={shelter} />
        <button className="btn btn-primary" onClick={find}>
          View matching deliveries
        </button>
      </div>
      <div className="grid-2">
        {needs.map((n) => (
          <article key={n.category + n.size} className="card">
            <UrgencyBadge urgency={n.urgency} />
            <h2>
              {n.openQty} × {pretty(n.category)} · {n.size}
            </h2>
            <p>
              {n.reservedQty ?? 0} committed · {Math.max(0, n.openQty - (n.reservedQty ?? 0))} still to
              allocate
            </p>
            <small>Updated {stamp(n.updatedAt)}</small>
          </article>
        ))}
      </div>
      {!needs.length && <p>No open requests.</p>}
    </>
  );
}
