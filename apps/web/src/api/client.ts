import type { Workspace, Stock } from '../../../../amplify/functions/operations/model';
import { fetchAuthSession } from 'aws-amplify/auth';
import { appConfig, getLocalUser, isAuthConfigured, isLocalMode } from '../config';

export type ItemCategory = 'blanket' | 'jacket' | 'sleeping_bag' | 'thermal_wear';
export type ItemSize = 'S' | 'M' | 'L' | 'XL' | 'CHILD' | 'ONE_SIZE' | 'OTHER';
export type ItemCondition = 'new' | 'good' | 'fair';
export type UrgencyLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type BundleStatus = Stock['status'];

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
  reservedQty?: number;
  urgency: UrgencyLevel;
  version: number;
  updatedAt: string;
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

  listBundles: (pointId: string, filters?: { category?: string; size?: string }, signedIn = false) => {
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

  reports: (from: number, to: number, cursor = '') =>
    request<{ events: Workspace['events']; cursor?: string }>(
      '/reports?from=' + from + '&to=' + to + '&cursor=' + cursor,
      { authRequired: true },
    ),
  workspace: () => request<Workspace>('/workspace', { authRequired: true }),
  action: (name: string, body: Record<string, unknown>, idempotencyKey: string) =>
    request<Record<string, unknown>>('/actions/' + name, {
      method: 'POST',
      authRequired: true,
      body,
      idempotencyKey,
    }),
};
