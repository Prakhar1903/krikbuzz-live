import { useCallback, useEffect, useRef, useState } from 'react';
import {
  detectPushSupport,
  ensureServiceWorkerRegistration,
  fetchPushStatus,
  hashPushEndpoint,
  registerPushSubscription,
  revokePushSubscription,
  serializePushSubscription,
  urlBase64ToUint8Array,
  withTimeout,
} from '../services/push';

export type WicketPushUiStatus =
  | 'loading'
  | 'unsupported'
  | 'insecure'
  | 'server_disabled'
  | 'guest'
  | 'denied'
  | 'offline'
  | 'unsubscribed'
  | 'subscribed'
  | 'error';

export interface UseWicketPushReturn {
  readonly status: WicketPushUiStatus;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly subscriptionCount: number;
  readonly enable: () => Promise<void>;
  readonly disable: () => Promise<void>;
  readonly refresh: () => Promise<void>;
}

export async function cleanupDevicePushOnLogout(
  matchId: string,
  token: string | null,
): Promise<void> {
  if (!token || typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return;
    try {
      await revokePushSubscription(matchId, token, subscription.endpoint);
    } catch {
      // Best-effort server cleanup on logout
    }
    try {
      await subscription.unsubscribe();
    } catch {
      // Best-effort browser unsubscribe on logout
    }
  } catch {
    // Ignore unsupported or inaccessible worker
  }
}

export function useWicketPush({
  matchId,
  token,
  userId,
  isAuthenticated,
  isOnline,
}: {
  readonly matchId: string;
  readonly token: string | null;
  readonly userId: string | null;
  readonly isAuthenticated: boolean;
  readonly isOnline: boolean;
}): UseWicketPushReturn {
  const [status, setStatus] = useState<WicketPushUiStatus>('loading');
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [subscriptionCount, setSubscriptionCount] = useState(0);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const generationRef = useRef(0);

  const syncState = useCallback(async () => {
    const myGen = ++generationRef.current;
    const support = detectPushSupport();
    if (!support.supported) {
      setStatus(support.reason === 'insecure_context' ? 'insecure' : 'unsupported');
      setErrorMessage(null);
      return;
    }

    if (!isOnline) {
      setStatus('offline');
      setErrorMessage(null);
      return;
    }

    setErrorMessage(null);
    const controller = new AbortController();
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const existingSub = await registration?.pushManager?.getSubscription();
      const endpointHash = existingSub
        ? await hashPushEndpoint(existingSub.endpoint)
        : undefined;

      const serverStatus = await fetchPushStatus(
        matchId,
        token,
        endpointHash,
        controller.signal,
      );
      if (generationRef.current !== myGen) return;

      setVapidPublicKey(serverStatus.vapidPublicKey);
      setSubscriptionCount(serverStatus.subscriptionCount);

      if (!serverStatus.serverEnabled || !serverStatus.vapidPublicKey) {
        setStatus('server_disabled');
        return;
      }

      if (!isAuthenticated || !serverStatus.authenticated) {
        setStatus('guest');
        return;
      }

      if (Notification.permission === 'denied') {
        setStatus('denied');
        return;
      }

      setStatus(existingSub && serverStatus.subscribed ? 'subscribed' : 'unsubscribed');
    } catch (error) {
      if (generationRef.current !== myGen) return;
      setStatus('error');
      setErrorMessage(
        error instanceof Error ? error.message : 'Unable to check notification status.',
      );
    }
  }, [isAuthenticated, isOnline, matchId, token]);

  useEffect(() => {
    void syncState();
  }, [syncState, userId]);

  const enable = useCallback(async () => {
    if (busy) return;
    const support = detectPushSupport();
    if (!support.supported) {
      setStatus(support.reason === 'insecure_context' ? 'insecure' : 'unsupported');
      return;
    }
    if (!isOnline) {
      setStatus('offline');
      setErrorMessage('Reconnect to the internet to enable wicket alerts.');
      return;
    }
    if (!isAuthenticated || !token) {
      setStatus('guest');
      setErrorMessage('Sign in to enable wicket alerts on this device.');
      return;
    }

    setBusy(true);
    setErrorMessage(null);
    try {
      const permission =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();

      if (permission === 'denied') {
        setStatus('denied');
        return;
      }
      if (permission !== 'granted') {
        setStatus('unsubscribed');
        return;
      }

      const registration = await ensureServiceWorkerRegistration();
      const serverStatus = await fetchPushStatus(matchId, token);
      if (!serverStatus.serverEnabled || !serverStatus.vapidPublicKey) {
        setVapidPublicKey(null);
        setStatus('server_disabled');
        return;
      }

      let subscription = await withTimeout(
        registration.pushManager.getSubscription(),
        10_000,
        'The browser could not check your notification subscription. Try again.',
      );
      if (!subscription) {
        subscription = await withTimeout(
          registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(serverStatus.vapidPublicKey) as BufferSource,
          }),
          30_000,
          'The browser push service did not respond. Check your connection and try again.',
        );
      }

      const serialized = serializePushSubscription(subscription);
      if (!serialized) {
        throw new Error('Browser did not provide valid push subscription keys.');
      }

      const registered = await registerPushSubscription(matchId, token, serialized);
      setVapidPublicKey(serverStatus.vapidPublicKey);
      setSubscriptionCount(registered.subscriptionCount);
      setStatus(registered.subscribed ? 'subscribed' : 'unsubscribed');
    } catch (error) {
      setStatus('error');
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not enable wicket notifications.',
      );
    } finally {
      setBusy(false);
    }
  }, [busy, isAuthenticated, isOnline, matchId, token]);

  const disable = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager?.getSubscription();
      if (subscription && token) {
        const result = await revokePushSubscription(matchId, token, subscription.endpoint);
        setSubscriptionCount(result.subscriptionCount);
        await subscription.unsubscribe();
      } else if (subscription) {
        await subscription.unsubscribe();
      }
      setStatus(vapidPublicKey ? 'unsubscribed' : 'server_disabled');
    } catch (error) {
      setStatus('error');
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not turn off wicket notifications.',
      );
    } finally {
      setBusy(false);
    }
  }, [busy, matchId, token, vapidPublicKey]);

  return {
    status,
    busy,
    errorMessage,
    subscriptionCount,
    enable,
    disable,
    refresh: syncState,
  };
}
