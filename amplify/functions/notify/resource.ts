import { defineFunction } from '@aws-amplify/backend';
export const notify = defineFunction({
  name: 'relief-notify',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 30,
});
