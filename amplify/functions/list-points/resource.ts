import { defineFunction } from '@aws-amplify/backend';

export const listPoints = defineFunction({
  name: 'list-points',
  entry: './handler.ts',
  runtime: 20,
});
