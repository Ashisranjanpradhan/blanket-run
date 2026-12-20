import { defineFunction } from '@aws-amplify/backend';
export const operations = defineFunction({
  name: 'relief-operations',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 25,
});
