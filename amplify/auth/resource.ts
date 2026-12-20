import { defineAuth, secret } from '@aws-amplify/backend';
import { postConfirmation } from './post-confirmation/resource';

const enableGoogleAuth = process.env.ENABLE_GOOGLE_AUTH === 'true';

const callbackUrls = (process.env.OAUTH_CALLBACK_URLS ?? 'http://localhost:5173/')
  .split(',')
  .map((u) => u.trim())
  .filter(Boolean);

const logoutUrls = (process.env.OAUTH_LOGOUT_URLS ?? 'http://localhost:5173/')
  .split(',')
  .map((u) => u.trim())
  .filter(Boolean);

/**
 * Amplify Auth (Cognito) configuration for Blanket Run.
 *
 * - Free email verification code (6-digit OTP via Cognito's built-in sender).
 * - Optional Google OAuth (set ENABLE_GOOGLE_AUTH=true and configure
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET via Amplify secrets; see docs/auth-setup.md).
 * - Role-based groups:
 *   - `volunteer` (auto-assigned via postConfirmation trigger on signup)
 *   - `coordinator` (admin-assigned: full audit trail + force-release claims)
 *   - `admin` (admin-assigned: full coordinator + administrative access)
 */
export const auth = defineAuth({
  loginWith: {
    email: {
      verificationEmailStyle: 'CODE',
      verificationEmailSubject: 'Blanket Run — Verify your email',
      verificationEmailBody: (createCode) =>
        `Welcome to Blanket Run!\n\nYour 6-digit verification code is: ${createCode()}\n\nEnter this code in the app to activate your volunteer account.`,
    },
    ...(enableGoogleAuth
      ? {
          externalProviders: {
            google: {
              clientId: secret('GOOGLE_CLIENT_ID'),
              clientSecret: secret('GOOGLE_CLIENT_SECRET'),
              scopes: ['email', 'profile', 'openid'],
              attributeMapping: {
                email: 'email',
                fullname: 'name',
              },
            },
            callbackUrls,
            logoutUrls,
          },
        }
      : {}),
  },
  groups: ['shelter', 'volunteer', 'coordinator', 'admin'],
  triggers: {
    postConfirmation,
  },
  access: (allow) => [allow.resource(postConfirmation).to(['addUserToGroup'])],
});
