import { expireReservations } from '../operations/handler';

// Pre-cutover claims have no custody evidence. They stay quarantined until a
// coordinator reconciles them, even when the old lease timestamp is in the past.
export const handler = async (): Promise<{ expiredCount: number }> => {
  const expiredCount = await expireReservations();
  console.log(JSON.stringify({ action: 'expireLeases.done', expiredCount }));
  return { expiredCount };
};
