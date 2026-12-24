export interface PushSubscriptionKeys {
  readonly p256dh: string;
  readonly auth: string;
}

export interface PushSubscriptionInput {
  readonly endpoint: string;
  readonly keys: PushSubscriptionKeys;
}

export interface PushSubscriptionStatusView {
  readonly serverEnabled: boolean;
  readonly vapidPublicKey: string | null;
  readonly authenticated: boolean;
  readonly subscribed: boolean;
  readonly subscriptionCount: number;
}

export interface WicketPushPayload {
  readonly type: 'wicket';
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly seq: number;
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly url: string;
  readonly simulated: true;
}

export interface PushDeliveryTarget {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export type PushSendResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly kind: 'expired' | 'rate_limited' | 'transient' | 'disabled' | 'invalid';
      readonly retryAfterMs?: number;
      readonly errorCode: string;
    };

export interface PushSender {
  readonly isConfigured: boolean;
  send(
    target: PushDeliveryTarget,
    payloadJson: string,
    options: { readonly timeoutMs: number; readonly ttlSeconds?: number },
  ): Promise<PushSendResult>;
}

export interface PushWorkerStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly pendingCount: number;
  readonly sentCount: number;
  readonly failedCount: number;
  readonly expiredCount: number;
}
