import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, type ClaimSummary } from '../api/client';

interface LeaseAlarmBannerProps {
  signedIn: boolean;
  onNotify: (text: string, tone?: 'info' | 'warn' | 'danger') => void;
}

const ALERT_THRESHOLD_MS = 10 * 60 * 1000; // 10 minutes

function playAlarmChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // Ignore audio errors if autoplay is blocked
  }
}

export function LeaseAlarmBanner({ signedIn, onNotify }: LeaseAlarmBannerProps) {
  const [expiringClaims, setExpiringClaims] = useState<Array<{ claim: ClaimSummary; remainingMin: number }>>([]);
  const [muted, setMuted] = useState(false);
  const alertedIdsRef = useRef<Set<string>>(new Set());

  const checkLeases = useCallback(async () => {
    if (!signedIn) {
      setExpiringClaims([]);
      return;
    }
    try {
      const data = await apiClient.getMyRoute();
      const now = Date.now();
      const soon: Array<{ claim: ClaimSummary; remainingMin: number }> = [];
      for (const claim of data.claims ?? []) {
        if (!claim.leaseExpiresAt) continue;
        const diff = Date.parse(claim.leaseExpiresAt) - now;
        if (diff > 0 && diff <= ALERT_THRESHOLD_MS) {
          const remainingMin = Math.max(1, Math.ceil(diff / 60_000));
          soon.push({ claim, remainingMin });
          if (!alertedIdsRef.current.has(claim.bundleId)) {
            alertedIdsRef.current.add(claim.bundleId);
            if (!muted) playAlarmChime();
            onNotify(
              `Lease expiring in ${remainingMin} min for bundle ${claim.bundleId}!`,
              'warn',
            );
          }
        }
      }
      setExpiringClaims(soon);
    } catch {
      // Ignore polling errors
    }
  }, [signedIn, muted, onNotify]);

  useEffect(() => {
    void checkLeases();
    const timer = window.setInterval(() => {
      void checkLeases();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [checkLeases]);

  const handleExtend = async (bundleId: string) => {
    try {
      await apiClient.extendLease(bundleId);
      alertedIdsRef.current.delete(bundleId);
      onNotify(`Extended lease for bundle ${bundleId}.`, 'info');
      void checkLeases();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to extend lease', 'danger');
    }
  };

  if (expiringClaims.length === 0) return null;

  return (
    <div
      role="alert"
      className="banner banner-warn"
      style={{
        marginBottom: '1rem',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.75rem',
        border: '2px solid #d97706',
      }}
    >
      <div>
        <strong>⏰ Lease Expiry Alarm:</strong>{' '}
        {expiringClaims
          .map((e) => `Bundle ${e.claim.bundleId} (${e.remainingMin}m left)`)
          .join(' · ')}
      </div>
      <div className="btn-group">
        {expiringClaims.map((e) => (
          <button
            key={e.claim.bundleId}
            type="button"
            className="btn btn-primary"
            onClick={() => void handleExtend(e.claim.bundleId)}
          >
            Extend {e.claim.bundleId}
          </button>
        ))}
        <button type="button" className="btn" onClick={() => setMuted((m) => !m)}>
          {muted ? '🔇 Unmute Alarm' : '🔔 Mute Alarm'}
        </button>
      </div>
    </div>
  );
}
