import { useCallback, useEffect, useState } from 'react';
import { getCurrentUser, signOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import {
  apiClient,
  ApiError,
  type CollectionPointSummary,
  type ShelterNeedItem,
  type ShelterSummary,
} from './api/client';
import { isApiConfigured, isAuthConfigured, isLocalMode, clearLocalUser, getLocalUser } from './config';
import { AuthDialog } from './components/AuthDialog';
import { LeaseAlarmBanner } from './components/LeaseAlarmBanner';
import { SamChatbot } from './components/SamChatbot';
import { HomeScreen } from './screens/HomeScreen';
import { PointDetailScreen } from './screens/PointDetailScreen';
import { ShelterDetailScreen } from './screens/ShelterDetailScreen';
import { MyRouteScreen, Opportunities } from './screens/MyRouteScreen';
import { Inventory, Requests, Profile, Users, Locations } from './screens/Catalog';
import { CoordinatorScreen, Reports } from './screens/CoordinatorScreen';
import { Title } from './screens/common';
import {
  active,
  blocked,
  pretty,
  stamp,
  type Actions,
  type Workspace,
  type Data,
} from './screens/workflow';

const labels: Record<string, string> = {
  home: 'Overview',
  find: 'Find deliveries',
  route: 'Deliveries',
  history: 'History',
  profile: 'Profile',
  requests: 'Requests',
  operations: 'Operations',
  inventory: 'Inventory',
  locations: 'Locations',
  reports: 'Reports',
  access: 'Users',
  alerts: 'Alerts',
};
const go = (page: string) => {
  location.hash = page;
};
// A retry keeps its key until the server returns a definitive result.
class RequestTracker {
  private sequence = 0;
  private submitting = false;
  private pending = new Map<string, string>();
  invalidate() {
    return ++this.sequence;
  }
  current(n: number) {
    return this.sequence === n;
  }
  start() {
    if (this.submitting) return false;
    this.submitting = true;
    return true;
  }
  finish() {
    this.submitting = false;
  }
  retryKey(code: string) {
    const key = this.pending.get(code) ?? crypto.randomUUID();
    this.pending.set(code, key);
    return key;
  }
  forget(code: string) {
    this.pending.delete(code);
  }
  reset() {
    this.invalidate();
    this.pending.clear();
  }
}
export function App() {
  const [account, user] = useState<string | null>(null),
    [auth, open] = useState(false);
  const [path, nav] = useState(location.hash.slice(1));
  const [points, setPoints] = useState<CollectionPointSummary[]>([]),
    [needs, setNeeds] = useState<ShelterNeedItem[]>([]),
    [shelters, setShelters] = useState<ShelterSummary[]>([]);
  const [data, set] = useState<Workspace>(),
    [busy, lock] = useState(false),
    [loading, setLoading] = useState(false),
    [error, fail] = useState(''),
    [notice, say] = useState(''),
    [synced, sync] = useState(0),
    [now, tick] = useState(() => Date.now());
  const [requests] = useState(() => new RequestTracker());
  const w = data?.me.userId === account ? data : undefined;
  const check = useCallback(async () => {
    let id: string | null = null;
    if (isLocalMode) id = getLocalUser()?.userId ?? null;
    else if (isAuthConfigured)
      try {
        id = (await getCurrentUser()).userId;
      } catch {
        id = null;
      }
    user(id);
    open(false);
  }, []);
  useEffect(() => {
    queueMicrotask(check);
    const stop = Hub.listen('auth', ({ payload }) => {
      if (['signedIn', 'signedOut'].includes(payload.event)) void check();
    });
    function change() {
      nav(location.hash.slice(1));
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', change);
    window.addEventListener('storage', check);
    return () => {
      stop();
      window.removeEventListener('hashchange', change);
      window.removeEventListener('storage', check);
    };
  }, [check]);
  const load = useCallback(async () => {
    if (!isApiConfigured) {
      fail('Set VITE_API_URL to connect the API.');
      return;
    }
    const n = requests.invalidate();
    setLoading(true);
    try {
      const [p, r, session] = await Promise.all([
        apiClient.listPoints(),
        apiClient.listNeeds(false),
        account ? apiClient.workspace() : undefined,
      ]);
      if (!requests.current(n)) return;
      setPoints(p.points);
      setNeeds(r.needs);
      setShelters(r.shelters);
      set(session);
      sync(Date.now());
      tick(Date.now());
      fail('');
    } catch (e) {
      if (!requests.current(n)) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) {
        set(undefined);
        if (e.status === 401) {
          clearLocalUser();
          user(null);
          open(true);
        }
      }
      fail(e instanceof Error ? e.message : 'Refresh failed. Check connection.');
    } finally {
      if (requests.current(n)) setLoading(false);
    }
  }, [account, requests]);
  useEffect(() => {
    queueMicrotask(load);
    const timer = setInterval(load, account ? 15000 : 30000);
    const clock = setInterval(() => tick(Date.now()), 10000);
    window.addEventListener('focus', load);
    return () => {
      requests.invalidate();
      clearInterval(timer);
      clearInterval(clock);
      window.removeEventListener('focus', load);
    };
  }, [load, account, requests]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => say(''), 5500);
    return () => clearTimeout(timer);
  }, [notice]);
  const ops = w?.me.role === 'admin' || w?.me.role === 'coordinator',
    shelter = w?.me.role === 'shelter';
  const tabs = !w
    ? ['home']
    : ops
      ? [
          'operations',
          'inventory',
          'requests',
          'find',
          'route',
          'reports',
          'locations',
          ...(w.me.role === 'admin' ? ['access'] : []),
          'history',
          'alerts',
          'profile',
          'home',
        ]
      : shelter
        ? ['requests', 'route', 'history', 'alerts', 'profile', 'home']
        : ['find', 'route', 'history', 'alerts', 'profile', 'home'];
  const [raw, filter] = path.split('/');
  const first =
    w && !ops && !shelter && w.runs.some((a) => active(a) || a.status === 'OFFERED') ? 'route' : tabs[0];
  const page = raw === 'point' || raw === 'shelter' || tabs.includes(raw) ? raw : first;
  const unread = w?.notifications.filter((n) => n.at > (w.me.readAt ?? '')).length ?? 0;
  useEffect(() => {
    document.title = (labels[page] ?? 'Locations') + ' | Blanket Run';
  }, [page]);
  async function act(name: string, body: Data, next?: string) {
    if (!requests.start()) return false;
    lock(true);
    say('');
    const code = JSON.stringify([account, name, body]);
    const key = requests.retryKey(code);
    try {
      const result = await apiClient.action(name, body, key);
      requests.forget(code);
      await load();
      say(
        result.overcommitted
          ? 'Request saved. Review active deliveries for excess commitments.'
          : name === 'donation'
            ? String(result.accepted) + ' items accepted · ' + String(result.rejected) + ' rejected.'
            : name === 'reserve'
              ? 'Pickup reserved. Follow the instructions below.'
              : 'Saved · ' + pretty(name),
      );
      if (next) go(next);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status > 0 && e.status < 500) requests.forget(code);
      await load();
      say(
        e instanceof ApiError
          ? e.message
          : 'Could not confirm the result. Retry the same action to check.',
      );
      return false;
    } finally {
      lock(false);
      requests.finish();
    }
  }
  const props: Actions | undefined = w ? { w, now, ops, go, act } : undefined;
  const point = points.find((p) => p.pointId === filter),
    site = shelters.find((s) => s.shelterId === filter);
  const find = (id: string) => {
    go(shelter ? 'requests' : 'find/' + id);
    if (!account) open(true);
  };
  const current = w?.runs.find((a) => a.volunteerId === w.me.userId && active(a));
  const task =
    current && w
      ? current.qty +
        ' × ' +
        pretty(current.category) +
        ' · ' +
        pretty(current.status) +
        ' · ' +
        w.points.find((p) => p.pointId === current.pointId)?.name +
        ' → ' +
        w.shelters.find((s) => s.shelterId === current.shelterId)?.name +
        (current.leaseExpiresAt ? ' · ' + stamp(current.leaseExpiresAt) : '')
      : undefined;
  const logout = async () => {
    if (isLocalMode) clearLocalUser();
    else await signOut();
    requests.reset();
    set(undefined);
    user(null);
    say('');
    go('home');
  };
  return (
    <>
      <a
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('content')?.focus();
        }}
        className="visually-hidden skip-link"
      >
        Skip to content
      </a>
      <header className="app-header">
        <div className="header-inner">
          <button className="brand-btn" onClick={() => go(first)}>
            Blanket Run
          </button>
          <div className="btn-group">
            {isLocalMode && <small>Local demo</small>}
            {w && (
              <span className="badge badge-ok">
                {w.me.name} · {w.me.role}
              </span>
            )}
            {account ? (
              <button className="btn" disabled={busy} onClick={() => void logout()}>
                Sign out
              </button>
            ) : (
              <button className="btn btn-primary" onClick={() => open(true)}>
                Sign in
              </button>
            )}
          </div>
          <nav className="primary-nav" aria-label="Primary">
            {tabs.map((t) => (
              <button
                key={t}
                className="nav-btn"
                aria-current={t === page ? 'page' : undefined}
                onClick={() => go(t)}
              >
                {t === 'find' && ops ? 'Dispatch' : labels[t]}
                {t === 'alerts' && unread ? ' (' + unread + ')' : ''}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main className="main-container" id="content" tabIndex={-1}>
        <div className="sync">
          <span>
            {error
              ? 'Refresh failed · displayed data may be stale'
              : synced
                ? 'Updated ' + new Date(synced).toLocaleTimeString()
                : 'Connecting…'}
          </span>
          <button className="nav-btn" disabled={loading} onClick={() => void load()}>
            Refresh
          </button>
        </div>
        {error && (
          <div role="alert" className="banner banner-danger">
            {error}
          </div>
        )}
        {notice && (
          <button role="status" className="feedback" onClick={() => say('')}>
            {notice} ×
          </button>
        )}
        <fieldset disabled={busy} className="workspace" key={account ?? 'public'}>
          {props &&
            page !== 'route' &&
            w?.runs.some(
              (a) =>
                a.volunteerId === account &&
                ['RESERVED', 'IN_TRANSIT'].includes(a.status) &&
                blocked(
                  w.requests.find(
                    (n) => n.shelterId === a.shelterId && n.size === a.size && n.category === a.category,
                  ),
                  now,
                ),
            ) && (
              <div role="alert" className="banner banner-warn">
                A destination needs review before pickup or handover.{' '}
                <button className="btn" onClick={() => go('route')}>
                  Review deliveries
                </button>
              </div>
            )}
          {props && <LeaseAlarmBanner {...props} />}
          {page === 'point' && point ? (
            <PointDetailScreen point={point} back={() => go('home')} find={find} />
          ) : page === 'shelter' && site ? (
            <ShelterDetailScreen
              shelter={site}
              needs={needs.filter((n) => n.shelterId === filter)}
              back={() => go('home')}
              find={() => find(site.shelterId)}
            />
          ) : page === 'home' ? (
            <HomeScreen
              points={points}
              shelters={shelters}
              needs={needs}
              loading={loading}
              onSelectPoint={(id) => go('point/' + id)}
              onSelectShelter={(id) => go('shelter/' + id)}
              onRefresh={() => void load()}
            />
          ) : props && w ? (
            <div key={page + w.me.role}>
              {page === 'operations' && <CoordinatorScreen {...props} />}
              {page === 'inventory' && <Inventory {...props} />}
              {page === 'requests' && <Requests {...props} />}
              {page === 'locations' && <Locations {...props} />}
              {page === 'access' && <Users {...props} />}
              {page === 'find' && <Opportunities {...props} filter={filter} />}
              {(page === 'route' || page === 'history') && (
                <MyRouteScreen {...props} history={page === 'history'} filter={filter} />
              )}
              {page === 'profile' && <Profile {...props} key={w.me.version} />}
              {page === 'reports' && <Reports {...props} />}
              {page === 'alerts' && (
                <>
                  <Title title="Notifications" sub="Latest 100 updates for your account and role." />
                  <button className="btn" onClick={() => void act('read', {})}>
                    Mark all read
                  </button>
                  {w.notifications.map((n) => (
                    <div className="line" key={n.id}>
                      {n.at > (w.me.readAt ?? '') ? '● ' : ''}
                      {n.message} · {stamp(n.at)}
                    </div>
                  ))}
                </>
              )}
            </div>
          ) : (
            <p>Loading location…</p>
          )}
        </fieldset>
      </main>
      <AuthDialog
        open={auth}
        onClose={() => open(false)}
        onSignedIn={() => {
          if (path === 'home') go('');
          void check();
        }}
      />
      <SamChatbot
        key={account ?? 'guest'}
        points={points}
        needs={needs}
        assistant={w?.assistant}
        task={task}
      />
    </>
  );
}
export default App;
