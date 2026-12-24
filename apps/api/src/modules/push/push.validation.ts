import crypto from 'node:crypto';
import net from 'node:net';
import { z } from 'zod';
import { AppError } from '../../utils/errors.js';

const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
  'notify.windows.com',
  'android.googleapis.com',
  'push.api.blackberry.com',
] as const;

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+={0,2}$/;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
    return true; // Reject all raw IPv4 literals for Web Push endpoints.
  }

  if (ipVersion === 6) {
    return true; // Reject all raw IPv6 literals for Web Push endpoints.
  }

  return false;
}

export function isSupportedPushEndpoint(rawEndpoint: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || isPrivateOrLocalHostname(host)) return false;

  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

export function hashPushEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex');
}

export const pushEndpointSchema = z
  .string()
  .trim()
  .min(16)
  .max(2048)
  .refine(isSupportedPushEndpoint, {
    message: 'Push endpoint must be an HTTPS URL from a supported Web Push provider.',
  });

export const registerPushSubscriptionSchema = z.object({
  endpoint: pushEndpointSchema,
  keys: z.object({
    p256dh: z
      .string()
      .trim()
      .min(40)
      .max(128)
      .regex(BASE64URL_REGEX, 'Invalid p256dh key encoding.'),
    auth: z
      .string()
      .trim()
      .min(16)
      .max(64)
      .regex(BASE64URL_REGEX, 'Invalid auth secret encoding.'),
  }),
});

export const revokePushSubscriptionSchema = z.object({
  endpoint: pushEndpointSchema,
});

export const pushStatusQuerySchema = z.object({
  endpointHash: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
});

export function validateMatchIdParam(matchId: string | undefined): string {
  if (!matchId || !/^[a-z0-9_-]{1,64}$/i.test(matchId)) {
    throw new AppError(400, 'INVALID_MATCH_ID', 'Invalid match identifier.');
  }
  return matchId;
}
