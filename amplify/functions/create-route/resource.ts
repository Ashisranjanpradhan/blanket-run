import { defineFunction } from '@aws-amplify/backend';

export const createRoute = defineFunction({
  name: 'create-route',
  entry: './handler.ts',
  runtime: 20,
});
