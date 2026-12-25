import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureServiceWorkerRegistration, detectPushSupport, urlBase64ToUint8Array, withTimeout } from '../src/services/push';
import { cleanupDevicePushOnLogout } from '../src/hooks/useWicketPush';

function loadServiceWorker(options: {
  clients?: Array<{
    url: string;
    visibilityState?: string;
    focused?: boolean;
    focus?: ReturnType<typeof vi.fn>;
    navigate?: ReturnType<typeof vi.fn>;
  }>;
} = {}) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const openWindow = vi.fn().mockResolvedValue(undefined);
  const matchAll = vi.fn().mockResolvedValue(options.clients ?? []);

  const self = {
    location: { origin: 'https://krikbuzz.example' },
    addEventListener: (name: string, fn: (event: unknown) => void) => {
      handlers[name] = fn;
    },
    registration: { showNotification },
    clients: { matchAll, openWindow },
  };

  runInNewContext(readFileSync('sw/sw.js', 'utf8'), {
    self,
    URL,
    version: 'test',
    files: ['/index.html'],
    caches: { match: async () => true },
  });

  return { handlers, showNotification, openWindow, matchAll };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Wicket Web Push frontend & service worker (Session 6.6)', () => {
  it('detects insecure context, unsupported browsers, and supported environments', () => {
    vi.stubGlobal('window', { isSecureContext: false });
    expect(detectPushSupport()).toEqual({ supported: false, reason: 'insecure_context' });

    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', {});
    expect(detectPushSupport()).toEqual({ supported: false, reason: 'unsupported_browser' });

    vi.stubGlobal('window', { isSecureContext: true, PushManager: function () {}, Notification: function () {} });
    vi.stubGlobal('navigator', { serviceWorker: {} });
    expect(detectPushSupport()).toEqual({ supported: true, reason: 'ok' });
  });

  it('converts base64url VAPID public keys to Uint8Array', () => {
    const sample65ByteVapid = Buffer.alloc(65, 4).toString('base64url');
    const bytes = urlBase64ToUint8Array(sample65ByteVapid);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(4);
  });

  it('displays wicket push notification when tab is backgrounded and suppresses when focused', async () => {
    const bg = loadServiceWorker({
      clients: [{ url: 'https://krikbuzz.example/', visibilityState: 'hidden', focused: false }],
    });

    const waitPromises: Promise<unknown>[] = [];
    bg.handlers.push!({
      data: {
        json: () => ({
          type: 'wicket',
          matchId: 'demo',
          cycleNumber: 2,
          seq: 45,
          title: 'WICKET! India 42/2 (5.3)',
          body: 'Aarav Kulkarni (b Mitchell Starc) · Simulated match',
          tag: 'krikbuzz-wicket-demo-2-45',
          url: '/?tab=live',
        }),
      },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    });
    await Promise.all(waitPromises);

    expect(bg.showNotification).toHaveBeenCalledWith(
      'WICKET! India 42/2 (5.3)',
      expect.objectContaining({
        tag: 'krikbuzz-wicket-demo-2-45',
        renotify: false,
        data: { url: '/?tab=live' },
      }),
    );

    // Focused same-origin tab suppresses duplicate background notification
    const fg = loadServiceWorker({
      clients: [{ url: 'https://krikbuzz.example/', visibilityState: 'visible', focused: true }],
    });
    const fgWaits: Promise<unknown>[] = [];
    fg.handlers.push!({
      data: {
        json: () => ({
          type: 'wicket',
          matchId: 'demo',
          cycleNumber: 2,
          seq: 46,
          title: 'WICKET! India 42/3 (5.4)',
          body: 'Rohan Iyer (c Starc) · Simulated match',
          tag: 'krikbuzz-wicket-demo-2-46',
          url: 'https://evil.example/phish',
        }),
      },
      waitUntil: (p: Promise<unknown>) => fgWaits.push(p),
    });
    await Promise.all(fgWaits);
    expect(fg.showNotification).not.toHaveBeenCalled();
  });

  it('focuses existing match tab on notificationclick and rejects arbitrary external URLs', async () => {
    const focus = vi.fn().mockResolvedValue(undefined);
    const navigate = vi.fn().mockResolvedValue(undefined);
    const sw = loadServiceWorker({
      clients: [{ url: 'https://krikbuzz.example/account', focus, navigate }],
    });

    const close = vi.fn();
    const waits: Promise<unknown>[] = [];
    sw.handlers.notificationclick!({
      notification: {
        close,
        data: { url: 'https://evil.example/steal' },
      },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);

    expect(close).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('https://krikbuzz.example/?tab=live');
    expect(sw.openWindow).not.toHaveBeenCalled();
  });

  it('revokes and unsubscribes device push subscription on logout', async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ removed: true, subscribed: false, subscriptionCount: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: {
            getSubscription: async () => ({
              endpoint: 'https://fcm.googleapis.com/fcm/send/device-logout',
              unsubscribe,
            }),
          },
        }),
      },
    });

    await cleanupDevicePushOnLogout('demo', 'jwt-token-123');

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/matches/demo/push-subscriptions'),
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

describe('withTimeout (push enable must never hang silently)', () => {
  it('resolves with the wrapped value when it settles in time', async () => {
    await expect(withTimeout(Promise.resolve('ready'), 1_000, 'too slow')).resolves.toBe('ready');
  });

  it('rejects with the given message when the promise never settles', async () => {
    await expect(
      withTimeout(new Promise(() => undefined), 20, 'service worker not ready'),
    ).rejects.toThrow('service worker not ready');
  });

  it('propagates the original rejection', async () => {
    await expect(
      withTimeout(Promise.reject(new Error('boom')), 1_000, 'too slow'),
    ).rejects.toThrow('boom');
  });
});

describe('push worker startup', () => {
  it.each(['lookup', 'registration', 'activation'])('times out stalled %s', async stage => {
    const pending = new Promise(() => {});
    vi.stubGlobal('navigator', { serviceWorker: {
      getRegistration: () => stage === 'lookup' ? pending : Promise.resolve(undefined),
      register: () => stage === 'registration' ? pending : Promise.resolve({}),
      ready: pending,
    } });
    await expect(ensureServiceWorkerRegistration(20)).rejects.toThrow('did not become ready');
  });
});
