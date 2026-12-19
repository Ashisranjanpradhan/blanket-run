import { defineFunction } from '@aws-amplify/backend';

export const getMyRoute = defineFunction({
  name: 'get-my-route',
  entry: './handler.ts',
  runtime: 20,
});
