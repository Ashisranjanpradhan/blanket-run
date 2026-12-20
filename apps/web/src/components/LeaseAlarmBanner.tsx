import { useEffect, useRef, useState } from 'react';
import type { Actions } from '../screens/workflow';
function playAlarmChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => void ctx.close();
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // Ignore audio errors if autoplay is blocked
  }
}

export function LeaseAlarmBanner({ w, now, act }: Actions) {
  const [muted, set] = useState(false);
  const played = useRef(new Set<string>());
  const soon = w.runs.filter(
    (a) =>
      a.volunteerId === w.me.userId &&
      a.status === 'RESERVED' &&
      a.leaseExpiresAt &&
      Date.parse(a.leaseExpiresAt) > now &&
      Date.parse(a.leaseExpiresAt) - now <= 600000,
  );
  useEffect(() => {
    for (const a of soon) {
      const id = a.id + a.leaseExpiresAt;
      if (!played.current.has(id)) {
        if (!muted) playAlarmChime();
        played.current.add(id);
      }
    }
  }, [soon, muted]);
  if (!soon.length) return null;
  return (
    <div className="banner banner-warn" role="alert">
      {soon.map((a) => (
        <div className="btn-group" key={a.id}>
          Pickup due in {Math.ceil((Date.parse(a.leaseExpiresAt!) - now) / 60000)} minutes · {a.bundleId}
          <button className="btn" onClick={() => void act('extend', { id: a.id, version: a.version })}>
            Request more time
          </button>
        </div>
      ))}
      <button className="btn" onClick={() => set(!muted)}>
        {muted ? 'Enable' : 'Mute'} chime
      </button>
    </div>
  );
}
