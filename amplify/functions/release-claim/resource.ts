import { defineFunction } from '@aws-amplify/backend';

export const releaseClaim = defineFunction({
  name: 'release-claim',
  entry: './handler.ts',
  runtime: 20,
});
