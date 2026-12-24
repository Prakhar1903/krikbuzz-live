import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import {
  createConfiguredPushSender,
  toPushSendResult,
  type WebPushTransport,
} from '../../src/modules/push/index.js';

const logger = pino({ level: 'silent' });
const target = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/example',
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7Dk',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};
const enabledConfig = {
  pushNotificationsEnabled: true,
  pushVapidPublicKey: 'BExamplePublicKey',
  pushVapidPrivateKey: 'example-private-key',
  pushVapidSubject: 'mailto:test@example.com',
};

function fakeTransport(behavior: () => Promise<{ statusCode: number }>): WebPushTransport {
  return {
    setVapidDetails: vi.fn(),
    sendNotification: vi.fn(behavior),
  };
}

describe('createConfiguredPushSender with a fake web-push transport', () => {
  it('sends through the transport with VAPID details, timeout and TTL', async () => {
    const transport = fakeTransport(async () => ({ statusCode: 201 }));
    const sender = createConfiguredPushSender(enabledConfig, logger, transport);
    expect(sender.isConfigured).toBe(true);
    expect(transport.setVapidDetails).toHaveBeenCalledWith(
      'mailto:test@example.com',
      'BExamplePublicKey',
      'example-private-key',
    );

    const result = await sender.send(target, '{"type":"wicket"}', { timeoutMs: 4000, ttlSeconds: 60 });
    expect(result).toEqual({ ok: true });
    expect(transport.sendNotification).toHaveBeenCalledWith(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      '{"type":"wicket"}',
      { timeout: 4000, TTL: 60 },
    );
  });

  it.each([
    [410, 'expired'],
    [404, 'expired'],
    [400, 'invalid'],
    [403, 'invalid'],
  ] as const)('maps HTTP %i to %s', async (statusCode, kind) => {
    const transport = fakeTransport(async () => {
      throw Object.assign(new Error('push failed'), { statusCode });
    });
    const sender = createConfiguredPushSender(enabledConfig, logger, transport);
    const result = await sender.send(target, '{}', { timeoutMs: 1000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.kind).toBe(kind);
  });

  it('maps 429 with Retry-After and network/5xx errors to retryable kinds', async () => {
    const rateLimited = fakeTransport(async () => {
      throw Object.assign(new Error('slow down'), {
        statusCode: 429,
        headers: { 'retry-after': '7' },
      });
    });
    const sender = createConfiguredPushSender(enabledConfig, logger, rateLimited);
    await expect(sender.send(target, '{}', { timeoutMs: 1000 })).resolves.toEqual({
      ok: false,
      kind: 'rate_limited',
      errorCode: 'PUSH_RATE_LIMITED',
      retryAfterMs: 7000,
    });

    expect(toPushSendResult(Object.assign(new Error('boom'), { statusCode: 503 }))).toMatchObject({
      kind: 'transient',
    });
    expect(toPushSendResult(new Error('ECONNRESET'))).toMatchObject({ kind: 'transient' });
  });

  it('stays disabled when the flag is off, keys are missing, or VAPID is rejected', async () => {
    const transport = fakeTransport(async () => ({ statusCode: 201 }));
    expect(
      createConfiguredPushSender({ ...enabledConfig, pushNotificationsEnabled: false }, logger, transport)
        .isConfigured,
    ).toBe(false);
    expect(
      createConfiguredPushSender({ ...enabledConfig, pushVapidPublicKey: undefined }, logger, transport)
        .isConfigured,
    ).toBe(false);

    const broken: WebPushTransport = {
      setVapidDetails() {
        throw new Error('bad keys');
      },
      sendNotification: transport.sendNotification,
    };
    const sender = createConfiguredPushSender(enabledConfig, logger, broken);
    expect(sender.isConfigured).toBe(false);
    await expect(sender.send(target, '{}', { timeoutMs: 1000 })).resolves.toMatchObject({
      ok: false,
      kind: 'disabled',
    });
  });
});
