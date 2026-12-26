import type { Logger } from 'pino';
import type { CommentaryService } from '../commentary/commentary.service.js';
import { buildCommentaryFacts } from '../commentary/commentary.facts.js';
import { renderFallbackCommentary } from '../commentary/commentary.fallback.js';
import type {
  CommentaryFacts,
  CommentaryFailureReason,
  CommentaryGenerationResult,
  CommentaryTeamContext,
} from '../commentary/commentary.types.js';
import type { PublicBall } from '../simulator/simulator.types.js';
import type { CloudflareNeuronBudget } from './cloudflare.budget.js';
import {
  CloudflareProviderError,
  type CloudflareInferenceRequest,
  type CloudflareInferenceResult,
} from './cloudflare.provider.js';
import {
  buildGranitePhrasePrompt,
  computeGraniteNeurons,
  validateAndRenderGranitePhraseSelection,
} from './granite.phrase-selector.js';

export interface CloudflareGraniteCommentaryDeps {
  readonly enabled: boolean;
  readonly infer?: (request: CloudflareInferenceRequest) => Promise<CloudflareInferenceResult>;
  readonly budget?: CloudflareNeuronBudget;
  readonly timeoutMs?: number;
  readonly maxConcurrency?: number;
  readonly maxBatchSize?: number;
  readonly logger?: Logger;
}

const DEFAULT_COOLDOWN_MS = 15_000;
const CONSERVATIVE_RESERVE_SINGLE = 0.45;
const CONSERVATIVE_RESERVE_PAIR = 0.65;

function mapErrorToFailureReason(err: unknown): {
  readonly reason: CommentaryFailureReason;
  readonly retryAfterMs?: number;
  readonly retryable: boolean;
} {
  if (err instanceof CloudflareProviderError) {
    switch (err.code) {
      case 'QUOTA_EXCEEDED':
      case 'BILLING_REQUIRED':
        return {
          reason: 'rate_limited',
          retryAfterMs: err.retryAfterMs ?? DEFAULT_COOLDOWN_MS,
          retryable: err.code === 'QUOTA_EXCEEDED',
        };
      case 'REQUEST_TIMEOUT':
        return { reason: 'timeout', retryable: true };
      case 'NETWORK_ERROR':
        return { reason: 'network_error', retryable: true };
      case 'PROVIDER_UNAVAILABLE':
        return { reason: 'provider_error', retryable: true };
      case 'INVALID_RESPONSE':
        return { reason: 'invalid_json', retryable: true };
      case 'AUTHENTICATION_FAILED':
      case 'INVALID_CONFIGURATION':
        return { reason: 'auth_error', retryable: false };
      default:
        return { reason: 'provider_error', retryable: false };
    }
  }
  return { reason: 'provider_error', retryable: true };
}

function buildFallback(
  facts: CommentaryFacts,
  failureReason: CommentaryFailureReason,
  durationMs: number,
  retryable: boolean,
  retryAfterMs?: number,
): CommentaryGenerationResult {
  return {
    matchId: facts.matchId,
    cycleNumber: facts.cycleNumber,
    seq: facts.seq,
    text: renderFallbackCommentary(facts),
    source: 'fallback',
    outcome: 'fallback',
    failureReason,
    retryable,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    durationMs,
  };
}

export function createCloudflareGraniteCommentaryService(
  deps: CloudflareGraniteCommentaryDeps,
): CommentaryService {
  const effectiveBatchSize = Math.max(1, Math.min(2, deps.maxBatchSize ?? 2));
  const maxConcurrency = Math.max(1, deps.maxConcurrency ?? 2);
  let activeCount = 0;
  let cooldownUntilMs = 0;
  const recentTemplates: string[] = [];

  function recordTemplate(template: string | null): void {
    if (!template) return;
    recentTemplates.push(template);
    if (recentTemplates.length > 10) {
      recentTemplates.shift();
    }
  }

  async function processChunk(
    chunk: readonly PublicBall[],
    teamContext?: CommentaryTeamContext,
  ): Promise<CommentaryGenerationResult[]> {
    const factsList = chunk.map((b) => buildCommentaryFacts(b, teamContext));
    const startedAt = performance.now();
    const elapsed = () => Math.max(0, Math.round(performance.now() - startedAt));

    if (!deps.enabled) {
      return factsList.map((f) => buildFallback(f, 'disabled', elapsed(), false));
    }
    if (!deps.infer) {
      return factsList.map((f) => buildFallback(f, 'missing_api_key', elapsed(), false));
    }

    const now = Date.now();
    if (now < cooldownUntilMs) {
      return factsList.map((f) =>
        buildFallback(f, 'rate_limited', elapsed(), true, cooldownUntilMs - now),
      );
    }

    if (activeCount >= maxConcurrency) {
      return factsList.map((f) => buildFallback(f, 'concurrency_saturated', elapsed(), true));
    }

    const reservedAmount =
      factsList.length === 2 ? CONSERVATIVE_RESERVE_PAIR : CONSERVATIVE_RESERVE_SINGLE;
    let reservedQuotaDay: string | null = null;

    if (deps.budget) {
      const reservation = await deps.budget.reserve(reservedAmount);
      if (!reservation.reserved) {
        return factsList.map((f) => buildFallback(f, 'rate_limited', elapsed(), false));
      }
      reservedQuotaDay = reservation.quotaDay;
    }

    activeCount += 1;
    let actualNeurons: number | null = null;
    try {
      const phrasePrompt = buildGranitePhrasePrompt(factsList, recentTemplates);
      const res = await deps.infer({
        prompt: phrasePrompt.prompt,
        maxTokens: phrasePrompt.mode === 'pair' ? 20 : 12,
        temperature: 0.2,
        responseFormat: phrasePrompt.responseFormat,
      });

      if (res.promptTokens !== null && res.completionTokens !== null) {
        actualNeurons = computeGraniteNeurons(res.promptTokens, res.completionTokens);
      }

      const validated = validateAndRenderGranitePhraseSelection(
        res.text,
        factsList,
        phrasePrompt,
      );

      return validated.map((item, idx) => {
        const facts = factsList[idx]!;
        if (item.ok) {
          recordTemplate(item.template);
          return {
            matchId: facts.matchId,
            cycleNumber: facts.cycleNumber,
            seq: facts.seq,
            text: item.text,
            source: 'ai',
            outcome: 'generated',
            retryable: false,
            durationMs: res.latencyMs,
          };
        }
        return buildFallback(
          facts,
          item.reason === 'invalid_json' ? 'invalid_json' : 'factual_mismatch',
          res.latencyMs,
          true,
        );
      });
    } catch (err) {
      const mapped = mapErrorToFailureReason(err);
      if (mapped.reason === 'rate_limited') {
        cooldownUntilMs = Math.max(
          cooldownUntilMs,
          Date.now() + (mapped.retryAfterMs ?? DEFAULT_COOLDOWN_MS),
        );
      }
      deps.logger?.warn(
        { failureReason: mapped.reason, requestedCount: factsList.length },
        'Cloudflare Granite commentary failed; using deterministic fallback',
      );
      return factsList.map((f) =>
        buildFallback(f, mapped.reason, elapsed(), mapped.retryable, mapped.retryAfterMs),
      );
    } finally {
      activeCount = Math.max(0, activeCount - 1);
      if (deps.budget) {
        await deps.budget.reconcile(reservedAmount, actualNeurons, reservedQuotaDay).catch(() => {});
      }
    }
  }

  return {
    async generateForDelivery(
      ball: PublicBall,
      teamContext?: CommentaryTeamContext,
    ): Promise<CommentaryGenerationResult> {
      const [res] = await this.generateForBatch([ball], teamContext);
      if (!res) throw new Error('Commentary generation produced no result.');
      return res;
    },

    async generateForBatch(
      balls: readonly PublicBall[],
      teamContext?: CommentaryTeamContext,
    ): Promise<CommentaryGenerationResult[]> {
      if (balls.length === 0) return [];
      const matchId = balls[0]!.matchId;
      const seenSeqs = new Set<number>();
      for (const b of balls) {
        if (b.matchId !== matchId) {
          throw new Error('Commentary batch cannot mix deliveries from different matches.');
        }
        if (b.cycleId !== balls[0]!.cycleId || b.cycleNumber !== balls[0]!.cycleNumber) {
          throw new Error('Commentary batch cannot mix deliveries from different cycles.');
        }
        if (seenSeqs.has(b.seq)) {
          throw new Error(`Duplicate delivery seq ${b.seq} in commentary batch.`);
        }
        seenSeqs.add(b.seq);
      }

      const outputs: CommentaryGenerationResult[] = [];
      for (let i = 0; i < balls.length; i += effectiveBatchSize) {
        const chunk = balls.slice(i, i + effectiveBatchSize);
        outputs.push(...(await processChunk(chunk, teamContext)));
      }
      return outputs;
    },
  };
}
