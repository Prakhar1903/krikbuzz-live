CREATE TABLE IF NOT EXISTS cloudflare_neuron_budget (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  quota_day date NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date,
  reserved_neurons numeric(12, 4) NOT NULL DEFAULT 0,
  used_neurons numeric(12, 4) NOT NULL DEFAULT 0,
  lifetime_requests bigint NOT NULL DEFAULT 0,
  lifetime_neurons numeric(12, 4) NOT NULL DEFAULT 0
);

INSERT INTO cloudflare_neuron_budget DEFAULT VALUES ON CONFLICT DO NOTHING;
