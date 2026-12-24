# Session 5.7A — Cloudflare Workers AI IBM Granite Benchmark

## Session 5.7A.1 live review • 24 December 2026

**Hold production integration.** The compact prompt fits the estimated free allowance, but only 10 of 16 lines passed on new adjacent pairs. The original configuration remains RED. These are benchmark results on main checkout `master` at `99a852f` with local changes. The production worker is unchanged.

### Real inference and accuracy

34 new sequential Granite calls used 2,728 prompt and 874 output tokens. All 34 returned responses, including truncated responses. Cloudflare usage fields imply 13.084668 neurons for this review. The imported ledger now records 49/60 attempts and 52.328688/100 estimated neurons including prior failure reservations. Remaining budget is 11 attempts and 47.671312 estimated neurons. No outstanding reservation. No Gemini calls. No dashboard billing measurement.

| Phase | Calls | Accepted lines | Estimated neurons | Median / p95 inference ms |
|---|---:|---:|---:|---:|
| Diagnostics, both formats | 2 | 0/4 | 1.215 | 2,097 / 2,392 |
| Compact comparison | 8 | 14/16 | 2.672 | 1,862 / 4,528 |
| JSON comparison | 8 | 7/16 | 4.346 | 1,685 / 3,244 |
| Compact held-out sequences | 8 | 16/16 | 2.568 | 1,236 / 2,391 |
| Compact novel adjacent pairs | 8 | 10/16 | 2.283 | 1,111 / 2,079 |

Only matched comparison rows select the candidate. Five of eight held-out pairs had identical rendered prompts to comparison rows despite different sequence numbers. The additional eight pairs use distinct prompts and adjacent deliveries in the same innings. They include repeated scores, extras, boundaries and wickets. Across the revised compact prompts 40/48 passed, leaving 8/48 requiring fallback. All formats and diagnostics together yielded 47/68. These figures use the final validator replayed on the original outputs. Validator changes were informed by these responses, so this is not an independent blind accuracy estimate.

I compared the generated lines against synthetic fixture facts. Examples include “No runs scored”, “Single run scored”, “1 run, leg bye” and “0 runs, LBW”. The sequence S1435 was a dot and received “Out”. A wide was assigned to S1460 instead of S1461. Other rejected lines included “0 LBW wicket” (unclear number), “0 C” and “4 B” (unexplained codes). One diagnostic copied both fact rows while the other invented a dismissal and was cut short. A matching score does not prove a line is fluent, complete or factual. Accepted phrases are terse and sometimes repetitive. Do not claim every-ball AI coverage.

### Cost and latency estimates

The [Cloudflare rate table](https://developers.cloudflare.com/workers-ai/platform/pricing/) gives 1,542 input and 10,158 output neurons per million tokens for Granite, with 10,000 neurons/day free. The 24 revised compact batches averaged 78.96 input tokens (standard deviation 4.73) and 18.88 output tokens (4.37). At 34,560 daily balls and full pairs, the measured sample implies the following estimates. This fixture mix overrepresents rare events and is not a day of production traffic.

| Retry allowance | Requests/day | Neurons/day |
|---|---:|---:|
| 0% | 17,280 | 5,417 |
| 2% | 17,626 | 5,526 |
| 5% | 18,144 | 5,688 |
| 10% | 19,008 | 5,959 |

Splitting 5% of pairs into singletons adds 864 prompts. Assuming a full prompt cost per singleton and proportional outputs, 5% retries then gives about 5,798 neurons/day. Repeating the most expensive observed compact pair all day would cost about 8,057 before retries. JSON comparison alone projects to 9,388/day before retries and 10,326 with 10% retries. No regeneration was performed. Estimated costs do not establish the cost of obtaining a valid line for every ball.

Compact inference p50/p95/max was 1,315/2,718/4,528 ms. Adding a 2.5 s wait to the first ball in each pair gives estimated visible delay of 2.90 s mean and 5.15 s p95 before worker polling, queueing, network delivery and persistence. No live worker was enabled.

### Changes and verification

Fixed the API workspace path to the root environment file, switched inference to a user message, removed names and tracking from the benchmark input, and replaced six-row test groups with two-row groups covering all comparison fixtures. The budget guard now checks the original counters and refuses conflicting state. Only the winning candidate reaches held-out testing. Unsupported claims, copied fields, ambiguous wicket counts and truncation are rejected. Explicit numeric labels are mapped back to original deliveries even with alternate separators. No positional guessing.

Run `npm run benchmark:granite` for offline fixtures. Run `npm run benchmark:granite -- --rescore` to revalidate local saved responses without network access or changing the ledger. The ignored report and ledger must already exist for rescoring. All four live phases have completed. Do not delete the ledger or rerun phases to obtain more requests.

100 tests passed across 11 focused suites with isolated PostgreSQL. API typecheck, focused ESLint and API build passed. The next experiment should target cross-row confusion, extras and concise dismissal wording using offline fixtures first. Require independent novel data before production approval.

## Session 5.7A.2 live review • 24 December 2026

**Hold production integration.** The second bounded Granite evaluation is complete, but accuracy and readability remain far below the required every-ball standard. The earlier red baseline remains unchanged: the original 0/24 accepted lines and 13,547.824128 estimated neurons/day are preserved above and in the original ignored report.

### Frozen sample and candidate

Seed `20261225` froze ten adjacent pairs from the same synthetic match cycle and innings before inference. The sample covers single/wide in both orders, dot/caught wicket in both orders, no-ball with batter runs beside a free hit, leg-bye/single in both orders, dot/bye, equal four-run totals with different attribution, and six/caught wicket. Normalized factual pair keys excluded earlier examples while ignoring IDs, names and prompt wording. No diagnostic call was used; the chosen `broadcast-labeled-v2` prompt remained frozen for all ten requests.

Offline comparison favored explicit broadcast labels for human clarity at the cost of prompt size: 247.6 mean characters and an estimated 4,349 neurons/day versus 202.3 characters and 4,003 neurons/day for the abbreviated alternative. These are prompt estimates, not measured provider usage. The live results below are the only evidence for output quality.

### Original real inference and first review (superseded by the audit below)

Ten sequential Cloudflare requests all returned, with no retries, truncations or provider failures. Each request contained two expected deliveries. The response on `A2-04` omitted its second line. One line was not parsed, leaving 19 parsed lines. Every output was reviewed against its canonical synthetic delivery facts independently of the validator, and factual and readability assessments were saved with the private results.

| Metric | Result |
| --- | ---: |
| Cumulative attempts / estimated neurons before | 49/60 · 52.328688/100 |
| New accuracy-v2 requests / estimated neurons | 10 · 4.059102 |
| Cumulative attempts / estimated neurons after | 59/60 · 56.387790/100 |
| In-flight reservation after run | None |
| Expected / parsed lines | 20 / 19 |
| Validator accepted / fallback-needed lines | 9/20 / 11/20 |
| Independently factually correct / incorrect / uncertain / not generated | 14 / 2 / 3 / 1 |
| Validator false acceptance / false rejection | 0 / 5 |
| Naturally readable, factually correct AI lines | 1/20 |
| Repetitive generated lines | 11/19 |

The whole-sample factual result is 14/20 (70%); excluding the three uncertain and one missing line would overstate coverage, so the all-20 denominator is primary. Validator acceptance was 45%, and fallback would still be needed for 55% of expected deliveries. Repetitive wording counts a generated line when a non-numeric word repeats after basic plural normalization; it is a simple diagnostic, not a linguistic quality model.

Examples from **real Granite output**:

- Validator accepted `S988: “Wide wide wide”`. It names the wide outcome, but is repetitive and omits the total; acceptance did not guarantee usable prose.
- Validator accepted `S1010: “1 run, 1 run by batter.”` The facts are correct, but it restates the same number awkwardly.
- Validator rejected factually supported `S1011: “2 runs, wide, 2 extras, 1 run completed, illegal delivery.”` It was overlong and triggered duplicate run checks.
- Validator rejected the concise, supported `S28: “Caught! Wicket down.”` as unsupported wording, one of five independently confirmed false rejections.
- Validator correctly rejected `S135: “1-0 lbw, 1ex”` and `S989: “Illegal delivery illegal”`: the source facts were a legal leg-bye with no wicket, and a legal single, respectively.

These are real outputs from this synthetic evaluation, not unit-test fixtures. There were no accepted fabricated facts in this small sample, but two false wicket/legality claims were generated and correctly rejected. The result is not evidence that the validator prevents all fabrications.

### Measured cost, latency and sustainability

Cloudflare returned 1,025 input and 244 output tokens in total (102.5/24.4 per pair), implying 4.059102 neurons at the documented Granite rates. Successful inference p50/p95/max latency was 1,390/1,916/1,916 ms. With the 2,500 ms delivery cadence, estimated mean visible delay is 2,684.9 ms and p95 is 4,416 ms, before queueing beyond one pair, persistence or network delivery.

The [official pricing page](https://developers.cloudflare.com/workers-ai/platform/pricing/) was rechecked: 1,542 input and 10,158 output neurons per million tokens, with 10,000 neurons/day free and $0.011 per 1,000 neurons above that allocation on Workers Paid. These projections use measured token counts, not dashboard billing. They exclude other Cloudflare consumers and do not establish this account's remaining daily allowance.

| Retry overhead | Full-pair requests/day | Full-pair neurons/day | 34,561-delivery requests/day | Partial-batch neurons/day |
| ---: | ---: | ---: | ---: | ---: |
| 0% | 17,280 | 7,014.128256 | 17,281 | 7,014.340494 |
| 2% | 17,626 | 7,154.579280 | 17,627 | 7,154.779818 |
| 5% | 18,144 | 7,364.838732 | 18,146 | 7,365.438804 |
| 10% | 19,008 | 7,715.549208 | 19,010 | 7,716.134496 |

The estimates remain under the nominal 8,000-neuron preferred ceiling and 10,000-neuron free allocation for this isolated workload, even with 10% retries. They are extrapolations from ten synthetic calls, not a reliability or account-billing guarantee. The one-delivery partial batch is modeled at half the measured pair tokens.

### Changes and verification

Added a separate frozen v2 manifest, scorer, isolated results report, per-request ledger reservations, resumable attempts, independent review records and projections. Existing v1 report bytes, charges and scores remain untouched. Tests cover normalized pair uniqueness, old-report preservation, frozen-manifest mutation, duplicate execution, failed-call coverage, resumability, interrupted reservations and budget exhaustion. Offline `npm run benchmark:granite -w @krikbuzz/api` reported `liveRequests: 0`; the only real provider calls were the ten explicitly authorized evaluation requests. No Gemini calls, production routing changes, staging, commits, pushes or deployment.

### Follow-up audit of the frozen responses

All 10 original responses were checked against regenerated delivery facts. No further inference or retries were used. The original report above stays available for comparison. Two original judgments changed.

- S27 said “Six! Six boundaries!” for one six. The plural claim is false. The original validator rejected it.
- S988 said “Wide wide wide” for two wides. The type matches, but the amount cannot be established from that phrase. Treat it as uncertain. The original validator accepted it.

With those corrections the manual tally is **12 correct, 3 incorrect, 4 uncertain and 1 missing** across 20 deliveries. The original validator passed eight correct but awkward lines and one uncertain line. It rejected four factually supported lines, including the only natural one. The original 11 rejected lines measure validator failure alone. Applying both quality requirements to that first pass leaves zero usable lines.

Run `npm run benchmark:granite -- --rescore` to reproduce the stored review and the separate offline broadcast screen. It reconciles both phases against the ledger, verifies pair order and token charges, and leaves the four private JSON files unchanged. The stored review still shows the historical 14/20. The corrected manual tally above is a separate assessment. The revised screen rejects repeated phrases, ambiguous totals and score dumps, and permits “Wicket down” with the supported dismissal. It accepted only S28, “Caught! Wicket down.” **1/20 usable, 19/20 need fallback.** This is a post-hoc result on known outputs. It does not establish better model generation or blind accuracy.

All 10 token charges reconcile to 4.059102 estimated neurons. The session allowance has 1 attempt and 43.612210 estimated neurons left. The frozen evaluation is complete. No new calls were made. 107 focused tests passed across 12 suites using isolated local PostgreSQL where needed. Typecheck, focused lint and API build passed.

**Hold integration.** The cost projection meets the preferred ceiling, but natural coverage falls well below 19/20. A future prompt needs fresh independent evaluation before any production trial.

## Historical Session 5.7A scope

- Verification date: 2026-12-24
- Git HEAD: `99a852f11b684bbf4cbe154994494ab2bae59c08`
- Branch: `prakhar1903-granite-benchmarking`
- Model: `@cf/ibm-granite/granite-4.0-h-micro`
- Dataset seed: `20261224`
- Live inference was tested once in this session; the run stopped at 15 attempts.
- No credentials are stored in the benchmark, report, or source files.
- Continuous commentary remains disabled.
- The provider remains disconnected from the production commentary worker.

## Official Cloudflare verification

Official sources checked on 2026-12-24:

- [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- [Workers AI limits](https://developers.cloudflare.com/workers-ai/platform/limits/)
- [Granite 4.0 H Micro model](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/)
- [Workers AI REST API](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)
- [Workers AI JSON mode](https://developers.cloudflare.com/workers-ai/features/json-mode/)

Current official findings:

| Item | Verified value |
| --- | --- |
| Model availability | Cloudflare-hosted text-generation model |
| Context window | 131,000 tokens |
| Free daily allocation | 10,000 neurons |
| Quota reset | Daily at 00:00 UTC |
| Granite input cost | 1,542 neurons per 1,000,000 tokens |
| Granite output cost | 10,158 neurons per 1,000,000 tokens |
| Text-generation request limit | 300 requests/minute, unless the model requires the paid plan |
| Generation parameter | `max_tokens`, default 256 |
| Temperature range | 0 to 5; this benchmark limits 0 to 0.3 |
| Structured output | `response_format` JSON schema/object support |
| Reasoning disable parameter | No separate disable-reasoning parameter is documented |

The 1,542/10,158 neuron rates match the prior project findings. Neuron and token quantities should be considered estimated until Cloudflare dashboard or account usage data confirms billing.

## Historical real-provider status

The bounded live benchmark ran using the local worktree configuration. Secret values are not included here.

| Metric | Current result |
| --- | --- |
| Real request attempts | 15 |
| Parsed successful responses | 12 |
| Provider/response failures | 3 |
| Estimated session neurons | 39.244, including conservative reserves for failed attempts |
| Dashboard-confirmed neurons | Not available |
| Successful-response latency range | 1,303–13,436 ms |
| Accepted AI commentary lines | 0 of 24 expected lines in the 12 parsed responses |
| Authentication | Requests reached inference; no authentication failure reported |

The live benchmark command is:

Live execution requires an explicit phase and local environment configuration. Run phases separately and inspect each result before proceeding; the runner refuses while `AI_COMMENTARY_ENABLED=true`:

```bash
npm run benchmark:granite -w @krikbuzz/api -- --live --phase=diagnostic
```

## Implemented benchmark components

Added a benchmark-only provider that:

- Uses the fixed HTTPS Cloudflare API origin.
- Restricts the model to IBM Granite 4.0 H Micro.
- Validates account ID, token presence, timeout, token limit, temperature, response content type, JSON shape, usage metadata, and finish reason.
- Supports both `result.response` and `result.choices[0].message.content`.
- Uses a bounded 64 KiB response body.
- Cleans timers and uses `AbortController`.
- Normalizes 400/401/402/403/404/408/429/500/502/503/504 failures.
- Never logs authorization headers or provider diagnostic payloads.
- Performs no automatic retry.

Added a synthetic fixture builder using the existing deterministic cricket engine and 2,000 deliveries from seed `20261224`. Current fixture distribution:

| Category | Count |
| --- | ---: |
| Dot | 605 |
| Single | 680 |
| Two runs | 186 |
| Three runs | 14 |
| Four boundary | 204 |
| Six boundary | 112 |
| Wide | 34 |
| Bye | 19 |
| Leg bye | 7 |
| No-ball | 4 |
| Bowled wicket | 31 |
| Caught wicket | 75 |
| LBW wicket | 29 |
| Free-hit delivery | 4 |
| Innings-ending delivery | 17 |
| Match-ending delivery | 8 |

The synthetic fixture pool is not stored in source or benchmark reports. Player names are synthetic and are never mapped to real users or private match data.

## Prompt strategies

The implementation supports four strategies:

| Strategy | Format |
| --- | --- |
| Natural | Compact cricket facts and numbered-delivery-style input |
| Compact | Pipe-delimited delivery facts |
| JSON | Pipe-delimited delivery facts plus a JSON schema response contract |
| Entity | Stable batter/bowler P/Q codes resolved only by the server |

The live runner allocates at most 60 request attempts: compatibility, matched prompt comparisons, unseen-delivery validation, and a stop on failures or budget exhaustion. In this run, it stopped after three normalized provider/response failures. The ignored cumulative budget file in `apps/api/.benchmark-output/` recorded 15 attempts and 39.244 estimated neurons; failed requests retain a conservative reservation.

The benchmark stopped before completing the comparison or unseen validation phase. No unseen-delivery validation was performed.

| Strategy | Attempts | Parsed responses | Accepted / expected lines | Mean input tokens | Mean output tokens | Mean latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Natural | 7 | 5 | 0 / 10 | 197.6 | 41.6 | 4,470 ms |
| Compact | 6 | 5 | 0 / 10 | 234.4 | 41.6 | 1,729 ms |
| JSON schema | 1 | 1 | 0 / 2 | 214 | 48 | 2,763 ms |
| Entity references | 1 | 1 | 0 / 2 | 248 | 48 | 2,911 ms |

Prompt comparison was not fully matched: the stop condition prevented all strategies from receiving equivalent completed samples. The per-strategy values include the compatibility call plus any successful comparison calls. The latency means include only parsed successful responses.

Representative actual output observed:

- Natural prompt, expected delivery IDs `S2` and `S4`: output referenced only `S6`, omitted one line, and included tracking text that did not match the row.
- Compact prompt, expected IDs `S2` and `S4`: output referenced only `S6` and claimed `TOTAL=1` although the selected rows were not both represented.
- JSON prompt: returned IDs `"1"` and `"2"` instead of the expected delivery IDs and described a defensive action not supported by the selected row.
- Entity prompt: returned an unrelated `P3|Q3` reference instead of the row-local entity codes.

Each parsed response failed deterministic batch validation; no AI line was accepted.

## Factual validation

The deterministic validator covers:

- Wrong or invented player identities.
- Cross-delivery entity substitution.
- Wrong runs, boundary types, extras, legality, and free hits.
- False or missing wicket claims.
- Incorrect caught/bowled/LBW attribution.
- Unsupported shots and player actions.
- Invented catchers, diving catches, pitch hits, crowd, atmosphere, partnerships, and records.
- Unsupported numeric speed, distance, angle, and pitch length claims.
- Missing, duplicate, unknown, malformed, empty, truncated, and unsafe batch entries.
- Independent preservation of valid batch lines.

This is a strict fallback guard, not a mathematical proof of factual correctness.

## Batch and latency projections

The simulator produces 34,560 deliveries/day. At batch size 2, that is approximately 17,280 inference requests/day.

| Batch size | Effective size | Requests/day | Earliest ball wait | Average queue delay |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 34,560 | 0 ms | 0 ms |
| 2 | 2 | 17,280 | 2,500 ms | 1,250 ms |
| 3 | 2 under 2.8 s wait | 17,280 | 2,500 ms | 1,250 ms |
| 4 | 2 under 2.8 s wait | 17,280 | 2,500 ms | 1,250 ms |
| 6 | 2 under 2.8 s wait | 17,280 | 2,500 ms | 1,250 ms |

Across the 12 parsed live responses, latency was p50 **2,066 ms**, nearest-rank p95 **13,436 ms**, and maximum **13,436 ms**. The first request took 13.4 seconds; this small sample does not establish a stable latency distribution. With batch size 2, estimated visible delay is about **3.32 seconds at p50** and **15.94 seconds at the observed p95** after adding queue wait. The observed mean inference time was about 3.06 seconds, or roughly 19.6 sequential requests/minute versus 12 incoming two-delivery batches/minute (about 61% average utilization); p95 behavior and retry pressure could still cause bursts of queue growth. No two-request concurrency run was performed.

For a locally modeled 1-second inference service and batch-size-2 incoming rate:

| Outage | Modeled queued requests | Modeled recovery |
| ---: | ---: | ---: |
| 15 seconds | 3 | 3.75 seconds |
| 60 seconds | 12 | 15 seconds |
| 5 minutes | 60 | 75 seconds |

These are offline event-simulation results, not provider measurements.

## Cost and retry sensitivity

Neuron formula:

```text
requestNeurons =
  (promptTokens * 1542 / 1,000,000)
  + (completionTokens * 10158 / 1,000,000)
```

Measured compact responses (compatibility plus comparison) averaged 234.4 input tokens and 41.6 completion tokens per two-delivery request. Applying the documented rates gives **0.7840176 neurons/request** and **13,547.824128 neurons/day** at 17,280 requests/day, before retries. This is a token-derived projection, not dashboard-confirmed billing.

| Scenario | Base requests | Retry calls | Total requests/day | Input tokens/day | Output tokens/day | Estimated neurons/day | Over 10,000 | Over preferred 8,000 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Measured mean, 0% retry | 17,280 | 0 | 17,280 | 4,050,432 | 718,848 | 13,547.824128 | 3,547.824128 | 5,547.824128 |
| Measured mean, 2% retry | 17,280 | 346 | 17,626 | 4,131,535 | 733,242 | 13,819.099206 | 3,819.099206 | 5,819.099206 |
| Measured mean, 5% retry | 17,280 | 864 | 18,144 | 4,252,954 | 754,791 | 14,225.222046 | 4,225.222046 | 6,225.222046 |
| Measured mean, 10% retry | 17,280 | 1,728 | 19,008 | 4,455,476 | 790,733 | 14,902.609806 | 4,902.609806 | 6,902.609806 |

For the partial-day case of 34,561 deliveries, the estimate includes 17,280 full two-ball batches and one single-ball partial batch. The partial request is modeled at half the measured two-ball token mean; this is an estimate, not a measured single-ball request. Retry calls are additional calls based on the base request count, and their token usage is counted once:

| Retry overhead | Base requests | Retry calls | Total requests | Input tokens | Output tokens | Estimated neurons | Over preferred 8,000 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0% | 17,281 | 0 | 17,281 | 4,050,550 | 718,869 | 13,548.219402 | 5,548.219402 |
| 2% | 17,281 | 346 | 17,627 | 4,131,650 | 733,262 | 13,819.479696 | 5,819.479696 |
| 5% | 17,281 | 865 | 18,146 | 4,253,300 | 754,852 | 14,226.375216 | 6,226.375216 |
| 10% | 17,281 | 1,729 | 19,010 | 4,455,816 | 790,794 | 14,903.753724 | 6,903.753724 |

These estimates extrapolate a small sample and are uncertain. The historical report preserves means only, not the underlying per-request token variance; the repair runner computes variance from live paired samples, but no new live samples were collected. Even the no-retry two-ball estimate is above the free allocation; the every-ball AI requirement therefore remains unsustainable at these historical rates.

The implementation supports 0%, 2%, 5%, and 10% retry overhead projections. Missing usage metadata is conservatively estimated from prompt characters and output limit rather than silently treating usage as zero.

Mathematical batch and retry behavior remains unbounded only in the offline functions; the live runner has a 60-request/session cap and a 100-estimated-neuron session cap.

## Gemini capacity

The project previously observed Gemini limits of 15 RPM, 250,000 TPM, and 500 RPD. That is historical and must not be treated as a live-dashboard reading.

297 innings summaries/day leave 203 Gemini requests/day before interactive usage and retries. Conservative operational ranges:

| Daily usage | After 297 summaries | Remaining before retries |
| --- | ---: | ---: |
| 50 chat + 25 Ask | 372 requests | 128 |
| 100 chat + 50 Ask | 447 requests | 53 |
| 200 chat + 100 Ask | 597 requests | 0 / capacity exceeded |
| 500 chat + 200 Ask | 997 requests | 0 / capacity exceeded |

Only requests that need Gemini interpretation or moderation should consume Gemini. Deterministic database answers should not call Gemini. Chat moderation must remain fail-closed.

## Tests

Verified in this session:

- Provider unit tests: 18 passed.
- Factual/prompt/unit tests: 10 passed.
- Combined benchmark tests: 28 passed.
- API typecheck: passed.
- Shared package build: passed.
- API production build: passed.
- Focused ESLint: passed.
- `git diff --check`: passed.

The provider suite has zero real network calls. Vitest mocks fetch and all live benchmark execution requires `--live`.
