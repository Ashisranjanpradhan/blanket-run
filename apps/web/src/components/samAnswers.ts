import {
  active,
  blocked,
  compatible,
  pretty,
  stamp,
  URGENCY_RANK,
  type Workspace,
  type Assignment,
} from '../screens/workflow';
import type { CollectionPointSummary, ShelterNeedItem, ShelterSummary } from '../api/client';

export interface SamData {
  points: CollectionPointSummary[];
  shelters: ShelterSummary[];
  needs: ShelterNeedItem[];
  workspace?: Workspace;
}

const guide: [RegExp, string][] = [
  [
    /sign in|login|register|account|password/,
    'Choose Sign in in the header. Use a role shortcut if available, or sign in with your email. Check Profile for your role.',
  ],
  [
    /verification|otp|confirmation code|handover code/,
    'When verification is enabled, get the pickup code from the collection point or the handover code from the receiving shelter. Enter it only in Deliveries.',
  ],
  [
    /return\b|damaged|short receipt/,
    'For a partial receipt, record the actual accepted count and a reason. Return the remainder to the collection point. A coordinator confirms physical return after inspection.',
  ],
  [
    /redirect|reroute|demand changed|cancel/,
    'Open Deliveries. If demand changes, redirect to a compatible request, cancel before pickup, or arrange a physical return after pickup.',
  ],
  [
    /forecast|reports?|export|csv|audit/,
    'Coordinators and admins can open Reports, select a period and export the audit data. The forecast estimates future needs from request changes.',
  ],
  [
    /users|permissions|roles|admin/,
    'Admins manage roles in Users after first sign-in. Bind a shelter operator to their receiving shelter. Coordinators manage dispatch, requests and stock.',
  ],
  [
    /donat|add stock|record stock|split|intake|remove stock/,
    'A coordinator registers a point in Locations, then enters inspected quantities and bundle size in Inventory. Only available lots can be split. Record a reason for removals.',
  ],
  [
    /(post|create|edit|close|reopen|publish|raise).*?(request|need)/,
    'In Requests, shelter staff or coordinators enter the cumulative total including items already received. To reopen, set a total above previous receipts.',
  ],
  [
    /plan my trip|directions|navigation|optimi[sz]/,
    'Open Deliveries → Plan my trip → Estimate locally for a straight-line estimate. Check opening hours and road conditions before setting out.',
  ],
  [
    /how (do|can|to) .*offer|dispatch/,
    'Coordinators can send a 10-minute offer from Find deliveries. Stock is reserved only when the volunteer accepts.',
  ],
  [
    /how (do|can|to) .*deliver|how (do|can|to) .*volunteer|how .*work|workflow|get started|what is blanket run/,
    'Check Profile for capacity and availability. In Find deliveries choose Accept delivery. In Deliveries confirm pickup, then handover. The shelter or coordinator confirms receipt. Check History for completion.',
  ],
  [
    /how .*recei|how .*handover/,
    'After pickup, the volunteer selects Confirm handover in Deliveries. The receiving shelter or coordinator selects Confirm receipt and records the accepted count.',
  ],
];

function describe(a: Assignment, w: Workspace) {
  const point = w.points.find((p) => p.pointId === a.pointId)?.name ?? a.pointId;
  const shelter = w.shelters.find((s) => s.shelterId === a.shelterId)?.name ?? a.shelterId;
  const now = Date.now();
  const need = w.requests.find(
    (n) => n.shelterId === a.shelterId && n.category === a.category && n.size === a.size,
  );
  const steps: Partial<Record<Assignment['status'], string>> = {
    OFFERED: 'Volunteer can accept or decline the offer.',
    RESERVED: 'Volunteer confirms pickup at the collection point.',
    IN_TRANSIT: 'Volunteer confirms handover at the shelter.',
    AWAITING_RECEIPT: 'Shelter or coordinator confirms receipt.',
    RETURN_PENDING: 'Return remaining items to the point for inspection.',
  };
  let next = steps[a.status] ?? '';
  if (['RESERVED', 'IN_TRANSIT'].includes(a.status) && blocked(need, now))
    next = 'Demand changed. Review the destination in Deliveries before proceeding.';
  if (a.leaseExpiresAt && ['OFFERED', 'RESERVED'].includes(a.status))
    next =
      Date.parse(a.leaseExpiresAt) <= now
        ? 'Deadline passed. Refresh Deliveries.'
        : stamp(a.leaseExpiresAt) + ' deadline. ' + next;
  return [
    a.bundleId + ' · ' + pretty(a.status),
    point + ' → ' + shelter,
    a.qty + ' × ' + pretty(a.category) + ' ' + a.size,
    a.receivedQty != null ? a.receivedQty + ' accepted' : '',
    a.issue ? 'Issue flagged' : '',
    next,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function answerSam(
  question: string,
  data: SamData,
  fallback: string,
  lease: string,
  intent = '',
  lang = 'en',
): string {
  const { points, shelters, needs, workspace: w } = data;
  const q = question.toLowerCase().trim();
  const units: Record<string, [string, string, string]> = {
    en: ['available bundles', 'open items', 'critical open items'],
    es: ['paquetes disponibles', 'artículos pendientes', 'artículos críticos pendientes'],
    fr: ['lots disponibles', 'articles demandés', 'articles critiques demandés'],
    hi: ['उपलब्ध बंडल', 'आवश्यक वस्तुएँ', 'अत्यावश्यक वस्तुएँ'],
  };
  const [bundlesLabel, needsLabel, criticalLabel] = units[lang] ?? units.en;
  const help = guide.find(([pattern]) => pattern.test(q));
  if (help) return help[1];
  const signIn = 'Sign in to see your deliveries, alerts and profile.';
  const list = (rows: string[], empty: string) => rows.join('\n\n') || empty;
  const item = /blanket|jacket|sleeping[ _]bag|thermal[ _]wear/.exec(q)?.[0].replace(' ', '_');
  const match = (name: string) =>
    q.includes(name.toLowerCase()) ||
    name
      .toLowerCase()
      .split(/\s+/)
      .some(
        (word) =>
          word.length >= 4 &&
          ![
            'point',
            'shelter',
            'collection',
            'center',
            'house',
            'hall',
            'home',
            'drop',
            'community',
          ].includes(word) &&
          q.split(/\W+/).includes(word),
      );
  const sites = shelters.filter((s) => match(s.name) || q.includes(s.shelterId.toLowerCase()));
  const places = points.filter((p) => match(p.name) || q.includes(p.pointId.toLowerCase()));
  const scoped = needs.filter(
    (n) =>
      (!item || item === n.category) &&
      (!sites.length || sites.some((s) => s.shelterId === n.shelterId)),
  );
  const critical = scoped.filter((n) => n.urgency === 'CRITICAL' && n.openQty > 0);
  const runs = w?.runs.filter((a) => active(a) || a.status === 'OFFERED') ?? [];
  const alerts = w?.notifications ?? [];
  const summary =
    points.reduce((sum, p) => sum + p.availableCount, 0) +
    ' available bundles · ' +
    needs.reduce((sum, n) => sum + n.openQty, 0) +
    ' open items';
  if (
    /updates?|latest|summary|overview|what.s new|dashboard|operations|actualizaciones|nouvelles|अपडेट/.test(
      q,
    )
  )
    return [
      summary,
      needs.filter((n) => n.urgency === 'CRITICAL' && n.openQty > 0).length + ' critical requests',
      w
        ? runs.length +
          ' active deliveries and offers · ' +
          runs.filter((a) => a.issue).length +
          ' flagged'
        : signIn,
      w ? alerts.filter((n) => n.at > (w.me.readAt ?? '')).length + ' unread alerts' : '',
      ...alerts.slice(0, 3).map((n) => stamp(n.at) + ' · ' + n.message),
    ]
      .filter(Boolean)
      .join('\n');
  if (/alerts?|notifications?|inbox|messages?|अलर्ट|avisos/.test(q))
    return w
      ? list(
          alerts
            .filter((n) => !q.includes('unread') || n.at > (w.me.readAt ?? ''))
            .map((n) => stamp(n.at) + ' · ' + n.message),
          'No matching alerts.',
        )
      : signIn;
  if (/profile|capacity|my load|my role|availability/.test(q))
    return w
      ? [
          w.me.role,
          w.me.available ? 'Available' : 'Unavailable',
          'Load ' + w.me.load + ' of ' + w.me.capacity,
          'Manage availability in Profile.',
        ].join(' · ')
      : signIn;
  if (/hours|open time|address|where is|locations?|map|horaires|dirección|पता/.test(q))
    return list(
      (places.length || sites.length ? [...places, ...sites] : [...points, ...shelters]).map(
        (p) => p.name + ' · ' + p.address + ' · ' + p.hours,
      ),
      'No locations found.',
    );
  const status = [
    'completed',
    'cancelled',
    'expired',
    'returned',
    'declined',
    'reserved',
    'in transit',
    'awaiting receipt',
    'return pending',
  ].find((s) => q.includes(s));
  const history = /history|completed|cancelled|expired|returned|declined|historial|इतिहास/.test(q);
  const deadline =
    /lease|extend|alarm|more time|deadline|time left|how much time|लीज़|plazo|délai/.test(q);
  const id = q.match(/\bbnd-[\w-]+/)?.[0];
  if (
    status ||
    history ||
    deadline ||
    /route|task|deliver|pick.?up|receipt|hand.?over|transit|offers?|status|issues?|what.*next|livraison|ruta|entrega|मार्ग|डिलीवरी/.test(
      q,
    ) ||
    (id && w?.runs.some((a) => a.bundleId.toLowerCase() === id))
  ) {
    if (!w) return deadline ? lease : signIn;
    const rows = w.runs
      .filter(
        (a) =>
          (id ? a.bundleId.toLowerCase() === id : history ? !runs.includes(a) : runs.includes(a)) &&
          (!q.includes('my ') || w.me.role === 'shelter' || a.volunteerId === w.me.userId) &&
          (!sites.length || sites.some((s) => s.shelterId === a.shelterId)) &&
          (!places.length || places.some((p) => p.pointId === a.pointId)) &&
          (!item || a.category === item) &&
          (!status || pretty(a.status) === status) &&
          (!q.includes('issue') || a.issue) &&
          (!q.includes('offer') || a.status === 'OFFERED'),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return (
      (deadline ? lease + '\n' : '') +
      list(
        rows.map((a) => describe(a, w)),
        history
          ? 'No matching delivery history.'
          : 'No matching deliveries or offers. Check Alerts for changes.',
      )
    );
  }
  if (
    /urgent|critical|critique|तत्काल|गंभीर|priority/.test(q) ||
    /needs?|requests?|shelter|जरूरत|ज़रूरत|refugio|besoin|demand/.test(q) ||
    sites.length
  ) {
    const urgent = /urgent|critical|critique|तत्काल|गंभीर|priority/.test(q);
    const rows = (urgent ? critical : scoped)
      .filter((n) => n.openQty > 0)
      .sort((a, b) => URGENCY_RANK[a.urgency].localeCompare(URGENCY_RANK[b.urgency]));
    return (
      rows.reduce((sum, n) => sum + n.openQty, 0) +
      ' ' +
      (urgent ? criticalLabel : needsLabel) +
      '\n' +
      rows
        .map(
          (n) =>
            n.shelterName +
            ' · ' +
            n.urgency +
            ' · ' +
            n.openQty +
            ' × ' +
            pretty(n.category) +
            ' ' +
            n.size +
            ' · ' +
            (n.reservedQty ?? 0) +
            ' reserved',
        )
        .join('\n')
    );
  }
  if (/match|what can i take|find work/.test(q)) {
    if (!w) return signIn;
    if (w.me.role === 'shelter')
      return 'Check incoming deliveries in Deliveries and manage demand in Requests.';
    const now = Date.now();
    return list(
      w.stock
        .filter(
          (b) =>
            b.status === 'AVAILABLE' &&
            (!item || item === b.category) &&
            w.me.available &&
            w.me.capacity - w.me.load >= b.qty,
        )
        .flatMap((b) =>
          w.requests
            .filter((n) => compatible(b, n, now))
            .map(
              (n) =>
                b.bundleId +
                ' → ' +
                (shelters.find((s) => s.shelterId === n.shelterId)?.name ?? n.shelterId) +
                ' · ' +
                n.urgency +
                ' · ' +
                b.qty +
                ' × ' +
                pretty(b.category),
            ),
        ),
      'No compatible matches for your availability and remaining capacity.',
    );
  }
  if (
    item ||
    id ||
    places.length ||
    /inventory|stock|bundle|available|supplies|स्टॉक|paquete/.test(q)
  ) {
    const selected = places.length ? places : points;
    if (item || id) {
      if (!w || w.me.role === 'shelter')
        return 'Open Overview → Inspect bundles at a collection point for item-level stock.';
      return list(
        w.stock
          .filter(
            (b) =>
              b.status === 'AVAILABLE' &&
              (!id || id === b.bundleId.toLowerCase()) &&
              (!item || item === b.category) &&
              selected.some((p) => p.pointId === b.pointId),
          )
          .map(
            (b) =>
              b.bundleId +
              ' · ' +
              points.find((p) => p.pointId === b.pointId)?.name +
              ' · ' +
              b.qty +
              ' × ' +
              pretty(b.category) +
              ' ' +
              b.size +
              ' · ' +
              b.condition,
          ),
        'No matching available bundles.',
      );
    }
    return (
      selected.reduce((sum, p) => sum + p.availableCount, 0) +
      ' ' +
      bundlesLabel +
      '\n' +
      selected.map((p) => p.name + ' · ' + p.availableCount + ' · ' + p.hours).join('\n')
    );
  }
  return intent && intent !== 'unknown'
    ? answerSam(intent, data, fallback, lease, '', lang)
    : fallback;
}
