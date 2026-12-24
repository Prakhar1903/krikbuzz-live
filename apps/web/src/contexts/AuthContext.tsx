import {
  createContext,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { PublicUser } from '@krikbuzz/shared';
import { cleanupDevicePushOnLogout } from '../hooks/useWicketPush';
import { ApiError } from '../services/api';
import {
  getMeRequest,
  loginRequest,
  signupRequest,
  type LoginPayload,
  type SignupPayload,
} from '../services/auth';
import { isRequestCurrent, readStoredToken, writeStoredToken, type AuthStatus } from './auth-state';

export interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  status: AuthStatus;
  isAuthenticated: boolean;
  sessionNotice: string | null;
  sessionError: string | null;
  signup: (payload: SignupPayload) => Promise<PublicUser>;
  login: (payload: LoginPayload) => Promise<PublicUser>;
  logout: () => void;
  restoreSession: () => Promise<void>;
  expireSession: (message?: string) => void;
  clearSessionNotice: () => void;
  syncUser: (user: PublicUser) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [user, setUser] = useState<PublicUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() =>
    readStoredToken() ? 'restoring' : 'unauthenticated',
  );
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Monotonic generation counter guards against stale async responses overwriting
  // a newer login or restoring a session after logout.
  const requestSeqRef = useRef(0);
  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  const abortRef = useRef<AbortController | null>(null);

  const restoreSession = useCallback(async () => {
    const storedToken = tokenRef.current ?? readStoredToken();
    if (!storedToken) {
      requestSeqRef.current += 1;
      abortRef.current?.abort();
      setUser(null);
      setToken(null);
      setSessionError(null);
      setStatus('unauthenticated');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestSeqRef.current;

    setStatus('restoring');
    setSessionError(null);

    try {
      const response = await getMeRequest(storedToken, controller.signal);
      if (!isRequestCurrent(reqId, requestSeqRef.current)) return;

      setToken(storedToken);
      setUser(response.user);
      setSessionNotice(null);
      setSessionError(null);
      setStatus('authenticated');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (!isRequestCurrent(reqId, requestSeqRef.current)) return;

      if (error instanceof ApiError && error.kind === 'unauthorized') {
        writeStoredToken(null);
        setToken(null);
        setUser(null);
        setSessionError(null);
        setSessionNotice('Your session has expired. Sign in to continue.');
        setStatus('unauthenticated');
        return;
      }

      // Preserve stored token during temporary network or server outages so the
      // user can retry without losing their valid session.
      setSessionError(
        error instanceof ApiError
          ? error.message
          : "Couldn't verify your session right now. Please try again.",
      );
      setStatus('unauthenticated');
    }
  }, []);

  useEffect(() => {
    if (readStoredToken()) {
      void restoreSession();
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [restoreSession]);

  useEffect(() => {
    if (!sessionError || !token) return;
    const retry = () => void restoreSession();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [sessionError, token, restoreSession]);

  const establishSession = useCallback((nextToken: string, nextUser: PublicUser) => {
    requestSeqRef.current += 1;
    abortRef.current?.abort();
    writeStoredToken(nextToken);
    tokenRef.current = nextToken;
    setToken(nextToken);
    setUser(nextUser);
    setSessionNotice(null);
    setSessionError(null);
    setStatus('authenticated');
  }, []);

  const signup = useCallback(
    async (payload: SignupPayload): Promise<PublicUser> => {
      abortRef.current?.abort();
      const reqId = ++requestSeqRef.current;
      const response = await signupRequest(payload);
      if (!isRequestCurrent(reqId, requestSeqRef.current)) {
        throw new DOMException('Superseded session request', 'AbortError');
      }
      establishSession(response.token, response.user);
      return response.user;
    },
    [establishSession],
  );

  const login = useCallback(
    async (payload: LoginPayload): Promise<PublicUser> => {
      // A failed login must not clear any existing active session.
      abortRef.current?.abort();
      const reqId = ++requestSeqRef.current;
      const response = await loginRequest(payload);
      if (!isRequestCurrent(reqId, requestSeqRef.current)) {
        throw new DOMException('Superseded session request', 'AbortError');
      }
      establishSession(response.token, response.user);
      return response.user;
    },
    [establishSession],
  );

  const logout = useCallback(() => {
    const activeToken = tokenRef.current;
    void cleanupDevicePushOnLogout('demo', activeToken);
    requestSeqRef.current += 1;
    abortRef.current?.abort();
    writeStoredToken(null);
    tokenRef.current = null;
    // Match the router's navigation priority so the old protected route
    // cannot redirect to login while the home navigation is still pending.
    startTransition(() => {
      setToken(null);
      setUser(null);
      setSessionNotice(null);
      setSessionError(null);
      setStatus('unauthenticated');
    });
  }, []);

  const expireSession = useCallback((message?: string) => {
    requestSeqRef.current += 1;
    abortRef.current?.abort();
    writeStoredToken(null);
    tokenRef.current = null;
    setToken(null);
    setUser(null);
    setSessionError(null);
    setSessionNotice(message ?? 'Your session has expired. Sign in to continue.');
    setStatus('unauthenticated');
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  const syncUser = useCallback((nextUser: PublicUser) => {
    setUser(nextUser);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      status,
      isAuthenticated: status === 'authenticated' && user !== null,
      sessionNotice,
      sessionError,
      signup,
      login,
      logout,
      restoreSession,
      expireSession,
      clearSessionNotice,
      syncUser,
    }),
    [
      user,
      token,
      status,
      sessionNotice,
      sessionError,
      signup,
      login,
      logout,
      restoreSession,
      expireSession,
      clearSessionNotice,
      syncUser,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
