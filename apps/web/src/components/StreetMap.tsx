import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
export interface Pin {
  name: string;
  lat: number;
  lng: number;
  point: boolean;
  select?: () => void;
}
export default function StreetMap({ pins, geometry }: { pins: Pin[]; geometry?: [number, number][] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pins.length || !ref.current) return;
    const map = L.map(ref.current, { scrollWheelZoom: false });
    L.tileLayer(import.meta.env.VITE_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(map);
    const bounds = L.latLngBounds(pins.map((p) => L.latLng(p.lat, p.lng)));
    if (geometry?.length)
      bounds.extend(L.polyline(geometry, { color: '#125a91' }).addTo(map).getBounds());
    for (const p of pins) {
      const label = document.createElement('span');
      label.textContent = p.name;
      L.circleMarker([p.lat, p.lng], {
        radius: 9,
        color: 'white',
        weight: 2,
        fillColor: p.point ? '#075bbb' : '#af2727',
        fillOpacity: 1,
      })
        .addTo(map)
        .bindTooltip(label)
        .on('click', () => p.select?.());
    }
    map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
    return () => {
      map.remove();
    };
  }, [pins, geometry]);
  return (
    <div
      role="region"
      aria-label="Street map"
      ref={ref}
      style={{ height: 330, isolation: 'isolate', borderRadius: 12 }}
    />
  );
}
