export {
  active,
  compatible,
  blocked,
  remaining,
  distance,
} from '../../../../amplify/functions/operations/model';
export type {
  Workspace,
  Person,
  Stock,
  Assignment,
  Need,
} from '../../../../amplify/functions/operations/model';
import type { Workspace, Need } from '../../../../amplify/functions/operations/model';
export {
  CATEGORIES,
  SIZES,
  CONDITIONS,
  URGENCY_LEVELS,
  URGENCY_RANK,
} from '../../../../amplify/functions/lib/types';
export type Data = Record<string, unknown>;
export type Actions = {
  w: Workspace;
  now: number;
  ops: boolean;
  go: (page: string) => void;
  act: (name: string, body: Data, next?: string) => Promise<boolean>;
};
export function pretty(s: string) {
  return s.replaceAll('_', ' ').toLowerCase();
}
export function stamp(s: string) {
  return new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
export const requestKey = (n: Need) => [n.shelterId, n.category, n.size].join('/');
