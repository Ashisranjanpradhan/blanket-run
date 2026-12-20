import { lazy, Suspense, useState } from 'react';
import { plan, type Visit } from './planning';
const StreetMap = lazy(() => import('../components/StreetMap'));
export function Trip({
  stops,
  origin,
  now,
}: {
  stops: Visit[];
  origin?: { lat: number; lng: number };
  now: number;
}) {
  const [result, set] = useState<Awaited<ReturnType<typeof plan>>>(),
    [message, show] = useState('');
  const service = import.meta.env.VITE_ROUTING_URL;
  async function calculate(road: boolean) {
    show('Planning…');
    set(undefined);
    try {
      set(await plan(stops, origin ?? stops[0], now, road ? service : undefined));
      show('');
    } catch (e) {
      show(e instanceof Error ? e.message : 'Planning failed.');
    }
  }
  if (!stops.length) return null;
  if (stops.length > 10) return <p>Open an individual delivery to plan fewer than 11 visits.</p>;
  return (
    <details className="card">
      <summary>Plan my trip · {stops.length} visits</summary>
      <p>
        Starts at {origin ? 'your saved position' : stops[0].name}. Includes eligible pickups, drop-offs
        and returns. Check opening hours and allow time for each handover.
      </p>
      <button className="btn" onClick={() => void calculate(false)}>
        Estimate locally
      </button>
      {service && (
        <button className="btn" onClick={() => void calculate(true)}>
          Share trip coordinates with routing and map providers
        </button>
      )}
      <p role="status">{message}</p>
      {result && (
        <>
          <strong>
            {result.minutes} min ·{' '}
            {result.geometry ? 'driving estimate' : 'straight-line estimate at 25 km/h'}
          </strong>
          <ol>
            {result.pins.map((p, i) => (
              <li key={i}>{p.name}</li>
            ))}
          </ol>
          {result.geometry && (
            <Suspense fallback="Loading map">
              <StreetMap pins={result.pins} geometry={result.geometry} />
            </Suspense>
          )}
        </>
      )}
    </details>
  );
}
