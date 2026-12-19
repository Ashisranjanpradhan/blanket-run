import { fetchAuthSession } from 'aws-amplify/auth';
import { appConfig, getLocalUser, isAuthConfigured, isLocalMode } from '../config';

export type ItemCategory = 'blanket' | 'jacket' | 'sleeping_bag' | 'thermal_wear';
export type ItemSize = 'S' | 'M' | 'L' | 'XL' | 'CHILD' | 'ONE_SIZE' | 'OTHER';
export type ItemCondition = 'new' | 'good' | 'fair';
export type UrgencyLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type BundleStatus = 'AVAILABLE' | 'CLAIMED' | 'DELIVERED';

export interface CollectionPointSummary {
  pointId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
  leaseMinutes: number;
  availableCount: number;
}

export interface BundleItem {
  bundleId: string;
  pointId: string;
  category: ItemCategory;
  size: ItemSize;
  condition: ItemCondition;
  qty: number;
  status: BundleStatus;
  version: number;
  leaseExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
  isClaimedByMe?: boolean;
  claimedBy?: string;
}

export interface ShelterSummary {
  shelterId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
  contact?: string;
}

export interface ShelterNeedItem {
  shelterId: string;
  shelterName: string;
  category: ItemCategory;
  size: ItemSize;
  openQty: number;
  urgency: UrgencyLevel;
  version: number;
  updatedAt: string;
}

export interface ClaimSummary {
  bundleId: string;
  pointId: string;
  category: ItemCategory;
  size: ItemSize;
  condition: ItemCondition;
  qty: number;
  leaseExpiresAt: string;
  createdAt: string;
}

export interface RouteStopView {
  stopId: string;
  bundleId: string;
  pointId: string;
  shelterId: string;
  shelterName: string;
  category: ItemCategory;
  size: ItemSize;
  qty: number;
  expectedNeedVersion: number;
  expectedOpenQty: number;
  status: 'PENDING' | 'DELIVERED' | 'FLAGGED';
  warning?: string;
  deliveredAt?: string;
  liveStatus?: 'READY' | 'NEED_CHANGED' | 'NEED_CLOSED' | 'BUNDLE_LOST';
  liveWarning?: string;
  currentOpenQty?: number;
  currentNeedVersion?: number;
}

export interface RouteView {
  routeId: string;
  volunteerId: string;
  status: 'ACTIVE' | 'COMPLETED';
  stops: RouteStopView[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditEventView {
  entityId: string;
  action: string;
  actor: string;
  reason?: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

export interface DeliverStopResult {
  status: 'DELIVERED' | 'NEED_CHANGED' | 'NEED_CLOSED' | 'BUNDLE_LOST' | 'REROUTED';
  warning?: string;
  currentOpenQty?: number;
  currentVersion?: number;
  expectedNeedVersion?: number;
  routeStatus?: 'ACTIVE' | 'COMPLETED';
  stops?: RouteStopView[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly payload?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, payload?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

async function getBearerToken(): Promise<string | null> {
  if (isLocalMode) {
    return getLocalUser()?.token ?? null;
  }
  if (!isAuthConfigured) return null;
  try {
    const session = await fetchAuthSession();
    return session.tokens?.idToken?.toString() ?? null;
  } catch {
    return null;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    authRequired?: boolean;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  if (!appConfig.apiUrl) {
    throw new ApiError(0, 'API URL is not configured. Set VITE_API_URL in apps/web/.env.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const token = await getBearerToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (options.authRequired) {
    throw new ApiError(401, 'Please sign in first to perform this action.', 'UNAUTHORIZED');
  }

  if (options.method === 'POST') {
    headers['Idempotency-Key'] = options.idempotencyKey ?? crypto.randomUUID();
  }

  const response = await fetch(`${appConfig.apiUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      typeof data.error === 'string' ? data.error : `Request failed (${response.status})`,
      typeof data.code === 'string' ? data.code : undefined,
      data,
    );
  }

  return data as T;
}

export const apiClient = {
  listPoints: () => request<{ points: CollectionPointSummary[] }>('/points'),

  listBundles: (
    pointId: string,
    filters?: { category?: string; size?: string },
    signedIn = false,
  ) => {
    const params = new URLSearchParams();
    if (filters?.category) params.set('category', filters.category);
    if (filters?.size) params.set('size', filters.size);
    const qs = params.toString();
    const basePath = signedIn
      ? `/me/points/${encodeURIComponent(pointId)}/bundles`
      : `/points/${encodeURIComponent(pointId)}/bundles`;
    return request<{ point: CollectionPointSummary; bundles: BundleItem[] }>(
      `${basePath}${qs ? `?${qs}` : ''}`,
    );
  },

  listNeeds: async (signedIn: boolean, shelterId?: string) => {
    const qs = shelterId ? `?shelterId=${encodeURIComponent(shelterId)}` : '';
    const path = signedIn ? `/shelters/needs${qs}` : `/needs${qs}`;
    return request<{ needs: ShelterNeedItem[]; shelters: ShelterSummary[] }>(path);
  },

  claimBundle: (bundleId: string, pointId: string, version: number, idempotencyKey?: string) =>
    request<{
      bundleId: string;
      pointId: string;
      status: 'CLAIMED';
      version: number;
      leaseExpiresAt: string;
    }>(`/bundles/${encodeURIComponent(bundleId)}/claim`, {
      method: 'POST',
      authRequired: true,
      idempotencyKey,
      body: { pointId, version },
    }),

  releaseClaim: (bundleId: string, pointId?: string, reason?: string) =>
    request<{ bundleId: string; pointId: string; status: 'AVAILABLE'; version: number }>(
      `/claims/${encodeURIComponent(bundleId)}/release`,
      {
        method: 'POST',
        authRequired: true,
        body: { pointId, reason },
      },
    ),

  extendLease: (bundleId: string, pointId?: string) =>
    request<{ bundleId: string; pointId: string; leaseExpiresAt: string; version: number }>(
      `/claims/${encodeURIComponent(bundleId)}/extend`,
      {
        method: 'POST',
        authRequired: true,
        body: { pointId },
      },
    ),

  createRoute: (
    stops: Array<{
      bundleId: string;
      pointId: string;
      shelterId: string;
      category: ItemCategory;
      size: ItemSize;
    }>,
  ) =>
    request<{ route: RouteView }>('/routes', {
      method: 'POST',
      authRequired: true,
      body: { stops },
    }),

  deliverStop: (
    routeId: string,
    stopId: string,
    action: 'deliver' | 'deliver_anyway' | 'reroute' = 'deliver',
  ) =>
    request<DeliverStopResult>(
      `/routes/${encodeURIComponent(routeId)}/stops/${encodeURIComponent(stopId)}/deliver`,
      {
        method: 'POST',
        authRequired: true,
        body: { action },
      },
    ),

  getMyRoute: () =>
    request<{ route: RouteView | null; claims: ClaimSummary[] }>('/me/route', {
      authRequired: true,
    }),

  listEvents: (limit = 40) =>
    request<{ events: AuditEventView[] }>(`/events?limit=${limit}`, {
      authRequired: true,
    }),
};
