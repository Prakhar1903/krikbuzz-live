-- Session 6.6: Opt-in Web Push subscriptions & transactional wicket outbox

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  endpoint_hash TEXT NOT NULL,
  p256dh_key TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, match_id, endpoint_hash)
);

CREATE INDEX IF NOT EXISTS push_subscriptions_match_idx
  ON push_subscriptions (match_id, user_id);

CREATE TABLE IF NOT EXISTS push_outbox_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  cycle_number INTEGER NOT NULL,
  ball_seq BIGINT NOT NULL,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'expired')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  lease_token UUID,
  lease_expires_at TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  UNIQUE (subscription_id, match_id, ball_seq)
);

CREATE INDEX IF NOT EXISTS push_outbox_due_idx
  ON push_outbox_jobs (status, next_attempt_at, created_at)
  WHERE status IN ('pending', 'processing');
