export const CATEGORIES = ['blanket', 'jacket', 'sleeping_bag', 'thermal_wear'] as const;
export type ItemCategory = (typeof CATEGORIES)[number];

export const SIZES = ['S', 'M', 'L', 'XL', 'CHILD', 'ONE_SIZE', 'OTHER'] as const;
export type ItemSize = (typeof SIZES)[number];

export const CONDITIONS = ['new', 'good', 'fair'] as const;
export type ItemCondition = (typeof CONDITIONS)[number];

export const URGENCY_LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type UrgencyLevel = (typeof URGENCY_LEVELS)[number];

export const URGENCY_RANK: Record<UrgencyLevel, string> = {
  CRITICAL: '1',
  HIGH: '2',
  MEDIUM: '3',
  LOW: '4',
};

export type BundleStatus = 'AVAILABLE' | 'CLAIMED' | 'DELIVERED';
export type StopStatus = 'PENDING' | 'DELIVERED' | 'FLAGGED';

export const MAX_BUNDLE_QTY = 100;
export const DEFAULT_LEASE_MINUTES = 45;

export interface CollectionPoint {
  PK: string;
  SK: string;
  entityType: 'POINT';
  pointId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
  leaseMinutes: number;
  availableCount: number;
}

export interface Bundle {
  PK: string;
  SK: string;
  entityType: 'BUNDLE';
  bundleId: string;
  pointId: string;
  category: ItemCategory;
  size: ItemSize;
  condition: ItemCondition;
  qty: number;
  status: BundleStatus;
  version: number;
  claimedBy?: string;
  leaseExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
  GSI1PK?: string;
  GSI1SK?: string;
}

export interface Shelter {
  PK: string;
  SK: string;
  entityType: 'SHELTER';
  shelterId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  contact: string;
  hours: string;
}

export interface ShelterNeed {
  PK: string;
  SK: string;
  entityType: 'NEED';
  shelterId: string;
  shelterName: string;
  category: ItemCategory;
  size: ItemSize;
  openQty: number;
  urgency: UrgencyLevel;
  version: number;
  updatedAt: string;
  GSI1PK?: string;
  GSI1SK?: string;
}

export interface ClaimRecord {
  PK: string;
  SK: string;
  entityType: 'CLAIM';
  bundleId: string;
  pointId: string;
  volunteerId: string;
  category: ItemCategory;
  size: ItemSize;
  condition: ItemCondition;
  qty: number;
  status: 'ACTIVE';
  leaseExpiresAt: string;
  createdAt: string;
  GSI1PK: string;
  GSI1SK: string;
}

export interface RouteStop {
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
  status: StopStatus;
  warning?: string;
  deliveredAt?: string;
}

export interface RouteRecord {
  PK: string;
  SK: string;
  entityType: 'ROUTE';
  routeId: string;
  volunteerId: string;
  status: 'ACTIVE' | 'COMPLETED';
  stops: RouteStop[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  PK: string;
  SK: string;
  entityType: 'EVENT';
  entityId: string;
  action: string;
  actor: string;
  reason?: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
  GSI1PK: 'EVENT_LOG';
  GSI1SK: string;
}

export function isValidCategory(value: unknown): value is ItemCategory {
  return typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value);
}

export function isValidSize(value: unknown): value is ItemSize {
  return typeof value === 'string' && (SIZES as readonly string[]).includes(value);
}

export function isValidPositiveQty(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_BUNDLE_QTY;
}
