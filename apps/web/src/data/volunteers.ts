export interface VolunteerProfile {
  id: string;
  name: string;
  email: string;
  area: string;
  lat: number;
  lng: number;
  available: boolean;
  vehicle: string;
}

export interface AssignedDelivery {
  bundleId: string;
  pointId: string;
  pointName: string;
  volunteerId: string;
  volunteerName: string;
  instructions: string;
  assignedAt: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
}

export const VOLUNTEER_ROSTER: VolunteerProfile[] = [
  {
    id: 'vol-1',
    name: 'Aarav Sharma',
    email: 'volunteer@local.test',
    area: 'Central Hub',
    lat: 12.9716,
    lng: 77.5946,
    available: true,
    vehicle: 'Hatchback',
  },
  {
    id: 'vol-2',
    name: 'Priya Nair',
    email: 'volunteer2@local.test',
    area: 'Indiranagar',
    lat: 12.9784,
    lng: 77.6408,
    available: true,
    vehicle: 'Scooter',
  },
  {
    id: 'vol-3',
    name: 'Rohan Verma',
    email: 'rohan@local.test',
    area: 'Koramangala',
    lat: 12.9352,
    lng: 77.6245,
    available: false,
    vehicle: 'Van',
  },
  {
    id: 'vol-4',
    name: 'Meera Iyer',
    email: 'meera@local.test',
    area: 'Jayanagar',
    lat: 12.9308,
    lng: 77.5838,
    available: true,
    vehicle: 'Sedan',
  },
];

const STORAGE_KEY = 'blanket_run_assignments_v1';

export function getAssignedDeliveries(): AssignedDelivery[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AssignedDelivery[]) : [];
  } catch {
    return [];
  }
}

export function saveAssignedDelivery(assignment: AssignedDelivery): void {
  const existing = getAssignedDeliveries().filter((a) => a.bundleId !== assignment.bundleId);
  localStorage.setItem(STORAGE_KEY, JSON.stringify([assignment, ...existing]));
}

export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * 111;
  const dLng = (lng2 - lng1) * 111 * Math.cos((lat1 * Math.PI) / 180);
  return Math.round(Math.sqrt(dLat * dLat + dLng * dLng) * 10) / 10;
}

export function pickPriorityVolunteer(pointLat: number, pointLng: number): VolunteerProfile {
  const sorted = [...VOLUNTEER_ROSTER].sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1;
    return distanceKm(pointLat, pointLng, a.lat, a.lng) - distanceKm(pointLat, pointLng, b.lat, b.lng);
  });
  return sorted[0];
}
