import { defineFunction } from '@aws-amplify/backend';

export const listNeeds = defineFunction({
  name: 'list-needs',
  entry: './handler.ts',
  runtime: 20,
});
