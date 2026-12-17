import { Amplify } from 'aws-amplify';

export const appConfig = {
  apiUrl: (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '',
  userPoolId: (import.meta.env.VITE_USER_POOL_ID as string | undefined) ?? '',
  userPoolClientId: (import.meta.env.VITE_USER_POOL_CLIENT_ID as string | undefined) ?? '',
};

export const isApiConfigured = Boolean(appConfig.apiUrl);
export const isAuthConfigured = Boolean(appConfig.userPoolId && appConfig.userPoolClientId);

export function configureAmplify(): void {
  if (!isAuthConfigured) return;
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: appConfig.userPoolId,
        userPoolClientId: appConfig.userPoolClientId,
      },
    },
  });
}
