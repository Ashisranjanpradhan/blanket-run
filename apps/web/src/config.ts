import { Amplify } from 'aws-amplify';

export const appConfig = {
  apiUrl: (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '',
  userPoolId: (import.meta.env.VITE_USER_POOL_ID as string | undefined) ?? '',
  userPoolClientId: (import.meta.env.VITE_USER_POOL_CLIENT_ID as string | undefined) ?? '',
};

export type UserRole = 'admin' | 'coordinator' | 'volunteer';

export function resolveRole(groups: string[]): UserRole {
  if (groups.includes('admin')) return 'admin';
  if (groups.includes('coordinator')) return 'coordinator';
  return 'volunteer';
}

export const isGoogleAuthEnabled = import.meta.env.VITE_ENABLE_GOOGLE_AUTH === 'true';

export const isLocalMode =
  import.meta.env.DEV && import.meta.env.VITE_LOCAL_MODE === 'true';

export const isApiConfigured = Boolean(appConfig.apiUrl);
export const isAuthConfigured = Boolean(appConfig.userPoolId && appConfig.userPoolClientId);

export interface LocalUser {
  userId: string;
  email: string;
  groups: string[];
  token: string;
}

const LOCAL_USER_KEY = 'blanket_run_local_user';

export function getLocalUser(): LocalUser | null {
  if (!isLocalMode) return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_USER_KEY);
    return raw ? (JSON.parse(raw) as LocalUser) : null;
  } catch {
    return null;
  }
}

export function setLocalUser(user: LocalUser): LocalUser {
  window.localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
  return user;
}

export function clearLocalUser(): void {
  window.localStorage.removeItem(LOCAL_USER_KEY);
}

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
