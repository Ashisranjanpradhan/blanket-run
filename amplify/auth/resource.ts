import { defineAuth } from '@aws-amplify/backend';

/**
 * Amplify Auth (Cognito) configuration for Blanket Run.
 * New volunteers join the 'volunteer' group; admins assign 'coordinator'.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  groups: ['volunteer', 'coordinator'],
});
