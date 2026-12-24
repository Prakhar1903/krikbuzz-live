import type { Logger } from 'pino';
import * as webPush from 'web-push';
import type { AppConfig } from '../../config/env.js';
import type { PushDeliveryTarget, PushSender, PushSendResult } from './push.types.js';

/** Minimal transport surface so tests can inject a fake `web-push` module. */
export interface WebPushTransport {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { timeout: number; TTL?: number },
  ): Promise<{ statusCode: number }>;
}

const defaultTransport: WebPushTransport = {
  setVapidDetails(subject, publicKey, privateKey) {
    webPush.setVapidDetails(subject, publicKey, privateKey);
  },
  async sendNotification(subscription, payload, options) {
    return webPush.sendNotification(subscription, payload, options);
  },
};

export function createDisabledPushSender(): PushSender {
  return {
    isConfigured: false,
    async send() {
      return {
        ok: false,
        kind: 'disabled',
        errorCode: 'PUSH_DISABLED',
      };
    },
  };
}

function parseRetryAfterMs(headers: Record<string, string> | undefined): number | undefined {
  const raw = headers?.['retry-after'];
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return undefined;
}

export function toPushSendResult(error: unknown): PushSendResult {
  const candidate = error as {
    statusCode?: unknown;
    headers?: Record<string, string>;
    code?: unknown;
    message?: unknown;
  } | null;
  const statusCode = typeof candidate?.statusCode === 'number' ? candidate.statusCode : null;

  if (statusCode === 404 || statusCode === 410) {
    return { ok: false, kind: 'expired', errorCode: `PUSH_EXPIRED_${statusCode}` };
  }
  if (statusCode === 429) {
    return {
      ok: false,
      kind: 'rate_limited',
      errorCode: 'PUSH_RATE_LIMITED',
      ...(parseRetryAfterMs(candidate?.headers) !== undefined
        ? { retryAfterMs: parseRetryAfterMs(candidate?.headers) }
        : {}),
    };
  }
  if (statusCode !== null && statusCode >= 400 && statusCode < 500) {
    return { ok: false, kind: 'invalid', errorCode: `PUSH_INVALID_${statusCode}` };
  }
  const code = typeof candidate?.code === 'string' ? candidate.code : 'PUSH_TRANSIENT';
  return { ok: false, kind: 'transient', errorCode: code };
}

export function createConfiguredPushSender(
  config: Pick<
    AppConfig,
    'pushNotificationsEnabled' | 'pushVapidPublicKey' | 'pushVapidPrivateKey' | 'pushVapidSubject'
  >,
  logger: Logger,
  transport: WebPushTransport = defaultTransport,
): PushSender {
  if (!config.pushNotificationsEnabled) {
    return createDisabledPushSender();
  }

  if (!config.pushVapidPublicKey || !config.pushVapidPrivateKey || !config.pushVapidSubject) {
    logger.warn(
      'PUSH_NOTIFICATIONS_ENABLED=true but VAPID keys or subject are missing; push delivery disabled',
    );
    return createDisabledPushSender();
  }

  try {
    transport.setVapidDetails(
      config.pushVapidSubject,
      config.pushVapidPublicKey,
      config.pushVapidPrivateKey,
    );
  } catch (error) {
    logger.warn(
      { err: error },
      'Invalid VAPID configuration; push delivery disabled',
    );
    return createDisabledPushSender();
  }

  logger.info('Web Push sender configured (VAPID)');
  return {
    isConfigured: true,
    async send(
      target: PushDeliveryTarget,
      payloadJson: string,
      options: { timeoutMs: number; ttlSeconds?: number },
    ): Promise<PushSendResult> {
      try {
        await transport.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          payloadJson,
          {
            timeout: options.timeoutMs,
            ...(options.ttlSeconds !== undefined ? { TTL: options.ttlSeconds } : {}),
          },
        );
        return { ok: true };
      } catch (error) {
        return toPushSendResult(error);
      }
    },
  };
}
