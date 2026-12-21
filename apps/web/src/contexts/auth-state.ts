import type { PublicUser } from '@krikbuzz/shared';

export type AuthStatus = 'restoring' | 'authenticated' | 'unauthenticated';

export const AUTH_TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

export interface AuthState {
  status: AuthStatus;
  user: PublicUser | null;
  token: string | null;
  sessionNotice: string | null;
  sessionError: string | null;
}

export const INITIAL_AUTH_STATE: AuthState = {
  status: 'unauthenticated',
  user: null,
  token: null,
  sessionNotice: null,
  sessionError: null,
};

/**
 * Guards against out-of-order async auth responses: only applies a result if
 * the request generation still matches the latest active transition.
 */
export function isRequestCurrent(requestId: number, currentRequestId: number): boolean {
  return requestId === currentRequestId;
}

export function readStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim().length > 0) {
      window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Session remains active in memory if sessionStorage is unavailable.
  }
}
