import { defineFunction } from '@aws-amplify/backend';

export const deliverStop = defineFunction({
  name: 'deliver-stop',
  entry: './handler.ts',
  runtime: 20,
});
