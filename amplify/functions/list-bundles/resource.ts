import { defineFunction } from '@aws-amplify/backend';

export const listBundles = defineFunction({
  name: 'list-bundles',
  entry: './handler.ts',
  runtime: 20,
});
