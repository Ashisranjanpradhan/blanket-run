import { defineFunction } from '@aws-amplify/backend';

export const extendLease = defineFunction({
  name: 'extend-lease',
  entry: './handler.ts',
  runtime: 20,
});
