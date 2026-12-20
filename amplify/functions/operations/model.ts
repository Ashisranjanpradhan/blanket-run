import type { Bundle, ShelterNeed, CollectionPoint, Shelter, AuditEvent } from '../lib/types';
export type Role = 'volunteer' | 'coordinator' | 'shelter' | 'admin';
export type Stock = Omit<Bundle, 'status'> & {
  status:
    Bundle['status'] | 'RESERVED' | 'IN_TRANSIT' | 'AWAITING_RECEIPT' | 'RETURN_PENDING' | 'REMOVED';
  donationId?: string;
  assignmentId?: string;
  parentId?: string;
};
export type Need = ShelterNeed & {
  reservedQty?: number;
  requestedQty?: number;
  deliveredQty?: number;
  deadline?: string;
  instructions?: string;
  closed?: boolean;
  minCondition?: Stock['condition'];
  partial?: boolean;
};
export type Person = {
  userId: string;
  name: string;
  role: Role;
  available: boolean;
  capacity: number;
  load: number;
  vehicle?: string;
  area?: string;
  shelterId?: string;
  suspended?: boolean;
  version: number;
  location?: { lat: number; lng: number; at: string };
  readAt?: string;
};
export type Stage =
  | 'OFFERED'
  | 'DECLINED'
  | 'RESERVED'
  | 'IN_TRANSIT'
  | 'AWAITING_RECEIPT'
  | 'COMPLETED'
  | 'RETURN_PENDING'
  | 'RETURNED'
  | 'EXPIRED'
  | 'CANCELLED';
export interface Assignment {
  id: string;
  volunteerId: string;
  pointId: string;
  bundleId: string;
  shelterId: string;
  category: Bundle['category'];
  size: Bundle['size'];
  condition: Bundle['condition'];
  qty: number;
  version: number;
  status: Stage;
  createdAt: string;
  updatedAt: string;
  leaseExpiresAt?: string;
  pickupAt?: string;
  deliveredAt?: string;
  receivedQty?: number;
  issue?: string;
  bundleVersion: number;
  needVersion: number;
}
export interface Notice {
  at: string;
  message: string;
  id: string;
}
export interface Workspace {
  verification: boolean;
  assistant: boolean;
  me: Person;
  people: Person[];
  runs: Assignment[];
  requests: Need[];
  stock: Stock[];
  events: AuditEvent[];
  notifications: Notice[];
  points: CollectionPoint[];
  shelters: Shelter[];
}
export function active(a: Assignment) {
  return ['RESERVED', 'IN_TRANSIT', 'AWAITING_RECEIPT', 'RETURN_PENDING'].includes(a.status);
}
export function remaining(n: Need) {
  return Math.max(0, n.openQty - (n.reservedQty ?? 0));
}
export function compatible(
  b: Pick<Stock, 'category' | 'size' | 'condition' | 'qty'>,
  n: Need,
  now: number,
) {
  const quality = { new: 3, good: 2, fair: 1 };
  return (
    b.category === n.category &&
    b.size === n.size &&
    quality[b.condition] >= quality[n.minCondition ?? 'fair'] &&
    !n.closed &&
    (!n.deadline || Date.parse(n.deadline) > now) &&
    remaining(n) >= b.qty &&
    (n.partial !== false || remaining(n) === b.qty)
  );
}
export function blocked(n: Need | undefined, now: number) {
  return (
    !n ||
    !!n.closed ||
    n.openQty < (n.reservedQty ?? 0) ||
    !!(n.deadline && Date.parse(n.deadline) <= now)
  );
}
export function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
