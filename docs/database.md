# PostgreSQL data model

[Architecture](../ARCHITECTURE.md) · [SQL migrations](../database/migrations/) · [Migration runner](../apps/api/src/db/migrate.ts)

The public match ID `demo` survives every restart of the simulated T20. A cycle identifies one game. A sequence identifies a delivery across the entire lifetime of the match.

## Core relationships

```mermaid
erDiagram
    matches ||--o{ match_cycles : contains
    match_cycles ||--o{ balls : records
    matches ||--o| match_runtime_state : resumes
    matches ||--o{ predictions : accepts
    users ||--o{ predictions : submits
    matches ||--o{ chat_messages : hosts
    users ||--o{ chat_messages : writes
    balls ||--o| commentary_jobs : queues
    matches ||--o{ innings_summaries : summarizes
```

| Tables | Responsibility |
| --- | --- |
| `users` | Normalized unique email, password hash and server-assigned role |
| `matches`, `match_cycles` | Stable identity, latest sequence and successive games |
| `balls`, `match_runtime_state` | Ordered history and the snapshot, random state and due time needed to resume |
| `predictions` | Choice, settlement status and earned points for each fan and over |
| `chat_messages`, `match_chat_state`, `chat_rate_limit_state` | Per-match chat order, idempotency and per-user rate limiting |
| `commentary_jobs`, `match_commentary_state` | Leased work and an independent publication cursor for commentary stored on balls |
| `innings_summaries` | One summary per match, cycle number and innings |
| `push_subscriptions`, `push_outbox_jobs` | Device subscriptions and queued wicket notifications |
| `gemini_request_budget`, `cloudflare_neuron_budget` | Persistent provider accounting across restarts |
| `schema_migrations` | Applied SQL filenames |

## Ordering and consistency

The match lock serializes delivery writes. The ball row, updated `last_seq` and runtime snapshot commit together. The unique key on `(match_id, seq)` prevents two writers assigning the same sequence. Displayed over labels cannot serve as unique keys because extras can leave the legal-ball count unchanged.

A replay reader first records the committed upper bound. It then pages by sequence with a bounded query equivalent to the following.

```sql
SELECT seq, total_runs, is_legal
FROM balls
WHERE match_id = $1 AND seq > $2 AND seq <= $3
ORDER BY seq
LIMIT 500;
```

Advance the lower bound to the last returned sequence. Newer deliveries belong to the next catch-up pass. Chat uses `chat_seq` and commentary uses `commentary_seq`, so a late worker result remains recoverable even when the client has already seen its ball.

## Operations

Run `npm run db:deploy` after building. The migration runner coordinates concurrent startup using a PostgreSQL advisory lock. Use a dedicated database ending in `_test` for integration tests because the fixtures reset tables.

Before moving data, stop writers, restore a verified backup to an empty target and compare migration history, table counts, cursors, provider budgets and the UTC-normalized simulator snapshot. Verify ordered replay and confirm that the first new delivery is exactly one sequence after the final restored ball. Monitor total disk usage including indexes and write-ahead logs.
