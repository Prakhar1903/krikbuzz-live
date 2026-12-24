import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.js';
import type { PushSender } from './push.types.js';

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

/**
 * Creates the configured Web Push sender.
 * Real VAPID / encrypted payload delivery requires the `web-push` package
 * (pending explicit dependency approval under AGENTS.md). Until approved and
 * configured with VAPID keys, this returns a safe disabled sender without
 * hand-rolling cryptography or contacting external push services.
 */
export function createConfiguredPushSender(
  config: Pick<
    AppConfig,
    'pushNotificationsEnabled' | 'pushVapidPublicKey' | 'pushVapidPrivateKey' | 'pushVapidSubject'
  >,
  logger: Logger,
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

  logger.warn(
    'Real Web Push transport requires the `web-push` package (pending dependency approval); push delivery remains disabled until approved',
  );
  return createDisabledPushSender();
}
