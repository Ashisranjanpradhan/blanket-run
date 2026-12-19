import { defineFunction } from '@aws-amplify/backend';

export const listEvents = defineFunction({
  name: 'list-events',
  entry: './handler.ts',
  runtime: 20,
});
