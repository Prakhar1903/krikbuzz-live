import { apiRequest } from './api';

export interface PushStatusResponse {
  readonly serverEnabled: boolean;
  readonly vapidPublicKey: string | null;
  readonly authenticated: boolean;
  readonly subscribed: boolean;
  readonly subscriptionCount: number;
}

export interface PushSupportCheck {
  readonly supported: boolean;
  readonly reason: 'ok' | 'insecure_context' | 'unsupported_browser';
}

/** Rejects after `ms` so a never-ready service worker cannot hang the UI. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Registers `/sw.js` if needed and waits (bounded) for it to become active.
 * Registration is normally done at app startup in production builds only, so
 * the enable flow must not assume `navigator.serviceWorker.ready` resolves.
 */
export async function ensureServiceWorkerRegistration(
  timeoutMs = 10_000,
): Promise<ServiceWorkerRegistration> {
  const getReadyWorker = async () => {
    const workers = navigator.serviceWorker;
    if (!(await workers.getRegistration())) {
      await workers.register('/sw.js', { scope: '/' });
    }
    return workers.ready;
  };
  return withTimeout(
    getReadyWorker(),
    timeoutMs,
    'The service worker did not become ready. Reload the page and try again.',
  );
}

export function detectPushSupport(): PushSupportCheck {
  if (typeof window === 'undefined') {
    return { supported: false, reason: 'unsupported_browser' };
  }
  if (!window.isSecureContext) {
    return { supported: false, reason: 'insecure_context' };
  }
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { supported: false, reason: 'unsupported_browser' };
  }
  return { supported: true, reason: 'ok' };
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

export async function hashPushEndpoint(endpoint: string): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
  const encoded = new TextEncoder().encode(endpoint);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function serializePushSubscription(subscription: PushSubscription): {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
} | null {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return null;
  }
  return {
    endpoint: json.endpoint,
    keys: {
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    },
  };
}

export async function fetchPushStatus(
  matchId: string,
  token: string | null,
  endpointHash?: string,
  signal?: AbortSignal,
): Promise<PushStatusResponse> {
  const query = endpointHash ? `?endpointHash=${encodeURIComponent(endpointHash)}` : '';
  return apiRequest<PushStatusResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/push-subscriptions${query}`,
    {
      method: 'GET',
      token,
      signal,
    },
  );
}

export async function registerPushSubscription(
  matchId: string,
  token: string,
  payload: {
    readonly endpoint: string;
    readonly keys: { readonly p256dh: string; readonly auth: string };
  },
): Promise<{ readonly subscribed: boolean; readonly subscriptionCount: number }> {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/push-subscriptions`, {
    method: 'POST',
    token,
    body: payload,
  });
}

export async function revokePushSubscription(
  matchId: string,
  token: string,
  endpoint: string,
): Promise<{ readonly removed: boolean; readonly subscribed: boolean; readonly subscriptionCount: number }> {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/push-subscriptions`, {
    method: 'DELETE',
    token,
    body: { endpoint },
  });
}
