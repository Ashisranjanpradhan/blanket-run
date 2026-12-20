import { defineFunction } from '@aws-amplify/backend';

export const expireLeases = defineFunction({
  name: 'expire-leases',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 60,
});
