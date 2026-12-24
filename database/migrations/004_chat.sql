-- 004_chat.sql
-- Adds persistent fan chat messages, independent per-match sequence state,
-- and bounded per-user rolling-window rate-limit state.

CREATE TABLE match_chat_state (
  match_id TEXT PRIMARY KEY REFERENCES matches (id) ON DELETE CASCADE,
  last_chat_seq BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT match_chat_state_last_seq_nonnegative_check CHECK (last_chat_seq >= 0)
);

CREATE TABLE chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE RESTRICT,
  chat_seq BIGINT NOT NULL,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  client_message_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT chat_messages_seq_positive_check CHECK (chat_seq > 0),
  CONSTRAINT chat_messages_text_length_check CHECK (char_length(text) BETWEEN 1 AND 300),
  CONSTRAINT chat_messages_match_seq_unique UNIQUE (match_id, chat_seq),
  CONSTRAINT chat_messages_idempotency_unique UNIQUE (match_id, user_id, client_message_id)
);

-- Supports user-scoped chat lookups without duplicating match/seq indexes.
CREATE INDEX chat_messages_user_created_idx
  ON chat_messages (user_id, created_at DESC);

-- One bounded row per user holding at most 5 active attempt timestamps in a rolling 10s window.
CREATE TABLE chat_rate_limit_state (
  user_id UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  attempt_timestamps TIMESTAMPTZ[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
