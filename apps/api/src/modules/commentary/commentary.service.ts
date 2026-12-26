import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import { createGeminiProvider, type AiCoordinator, type AiTextProvider } from '../ai/index.js';
import { createCloudflareNeuronBudget } from '../ai/cloudflare.budget.js';
import { createCloudflareGraniteCommentaryService } from '../ai/cloudflare.commentary.js';
import { createCloudflareProvider } from '../ai/cloudflare.provider.js';
import type { PublicBall } from '../simulator/simulator.types.js';
import { buildCommentaryFacts } from './commentary.facts.js';
import { renderFallbackCommentary } from './commentary.fallback.js';
import { buildCommentaryUserPrompt, COMMENTARY_SYSTEM_INSTRUCTION } from './commentary.prompt.js';
import {
  commentaryEnvelopeSchema,
  commentaryItemSchema,
  commentarySequenceSchema,
  commentaryResponseJsonSchema,
  MAX_COMMENTARY_BATCH_SIZE,
  type CommentaryModelItem,
} from './commentary.schemas.js';
import type {
  CommentaryFacts,
  CommentaryFailureReason,
  CommentaryGenerationResult,
  CommentaryTeamContext,
} from './commentary.types.js';
import { validateAndRenderCommentary } from './commentary.validator.js';

export interface CommentaryServiceDeps {
  readonly provider?: AiTextProvider;
  readonly enabled: boolean;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxConcurrency: number;
  readonly maxBatchSize: number;
  readonly logger?: Logger;
}

export interface CommentaryService {
  generateForDelivery(
    ball: PublicBall,
    teamContext?: CommentaryTeamContext,
  ): Promise<CommentaryGenerationResult>;
  generateForBatch(
    balls: readonly PublicBall[],
    teamContext?: CommentaryTeamContext,
  ): Promise<CommentaryGenerationResult[]>;
}

const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 15_000;


function isRetryableFailure(reason: CommentaryFailureReason): boolean {
  return (
    reason === 'timeout' ||
    reason === 'network_error' ||
    reason === 'rate_limited' ||
    reason === 'provider_error' ||
    reason === 'empty_response' ||
    reason === 'invalid_json' ||
    reason === 'invalid_schema' ||
    reason === 'missing_sequence' ||
    reason === 'duplicate_sequence' ||
    reason === 'factual_mismatch' ||
    reason === 'concurrency_saturated'
  );
}

function buildFallbackResult(
  facts: CommentaryFacts,
  failureReason: CommentaryFailureReason,
  durationMs: number,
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
    retryable: isRetryableFailure(failureReason),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    durationMs,
  };
}

export function createCommentaryService(deps: CommentaryServiceDeps): CommentaryService {
  const effectiveBatchSize = Math.max(1, Math.min(MAX_COMMENTARY_BATCH_SIZE, deps.maxBatchSize));
  const maxConcurrency = Math.max(1, deps.maxConcurrency);
  let activeCount = 0;
  let cooldownUntilMs = 0;

  async function processSingleChunk(
    chunk: readonly PublicBall[],
    teamContext?: CommentaryTeamContext,
  ): Promise<CommentaryGenerationResult[]> {
    const factsList = chunk.map((b) => buildCommentaryFacts(b, teamContext));
    const startedAt = performance.now();
    const elapsed = () => Math.max(0, Math.round(performance.now() - startedAt));

    if (!deps.enabled) {
      return factsList.map((f) => buildFallbackResult(f, 'disabled', elapsed()));
    }

    if (!deps.provider) {
      return factsList.map((f) => buildFallbackResult(f, 'missing_api_key', elapsed()));
    }

    const now = Date.now();
    if (now < cooldownUntilMs) {
      return factsList.map((f) =>
        buildFallbackResult(f, 'rate_limited', elapsed(), cooldownUntilMs - now),
      );
    }

    if (activeCount >= maxConcurrency) {
      return factsList.map((f) => buildFallbackResult(f, 'concurrency_saturated', elapsed()));
    }

    activeCount += 1;
    try {
      const request = {
        model: deps.model,
        systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
        userText: buildCommentaryUserPrompt(factsList),
        responseJsonSchema: commentaryResponseJsonSchema,
        timeoutMs: deps.timeoutMs,
        maxOutputTokens: Math.min(512, 96 * factsList.length),
        temperature: 0.4,
      };
      let result;
      try {
        result = await deps.provider.generateStructuredJson(request);
      } catch {
        deps.logger?.warn({ requestedCount: factsList.length }, 'Commentary provider threw');
        return factsList.map((f) => buildFallbackResult(f, 'provider_error', elapsed()));
      }

      if (!result.ok) {
        if (result.reason === 'rate_limited') {
          const waitMs = Math.max(1_000, result.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS);
          cooldownUntilMs = Math.max(cooldownUntilMs, Date.now() + waitMs);
        }

        deps.logger?.warn(
          {
            matchId: factsList[0]?.matchId,
            requestedCount: factsList.length,
            failureReason: result.reason,
            durationMs: result.durationMs,
          },
          'AI commentary provider failed; using deterministic fallback',
        );

        return factsList.map((f) =>
          buildFallbackResult(
            f,
            result.reason,
            result.durationMs,
            result.reason === 'rate_limited'
              ? Math.max(0, cooldownUntilMs - Date.now())
              : result.retryAfterMs,
          ),
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(result.rawJsonText);
      } catch {
        deps.logger?.warn(
          {
            matchId: factsList[0]?.matchId,
            requestedCount: factsList.length,
            failureReason: 'invalid_json',
            durationMs: result.durationMs,
          },
          'AI commentary returned invalid JSON; using deterministic fallback',
        );
        return factsList.map((f) => buildFallbackResult(f, 'invalid_json', result.durationMs));
      }

      const parsedBatch = commentaryEnvelopeSchema.safeParse(parsedJson);
      if (!parsedBatch.success) {
        deps.logger?.warn(
          {
            matchId: factsList[0]?.matchId,
            requestedCount: factsList.length,
            failureReason: 'invalid_schema',
            durationMs: result.durationMs,
          },
          'AI commentary failed schema validation; using deterministic fallback',
        );
        return factsList.map((f) => buildFallbackResult(f, 'invalid_schema', result.durationMs));
      }

      // Map items strictly by seq (never by array position) and detect duplicates.
      const itemsBySeq = new Map<number, CommentaryModelItem>();
      const duplicateSeqs = new Set<number>();
      const invalidSeqs = new Set<number>();
      for (const raw of parsedBatch.data.items) {
        const identity = commentarySequenceSchema.safeParse(raw);
        if (!identity.success) continue;
        const { seq } = identity.data;
        if (itemsBySeq.has(seq) || invalidSeqs.has(seq)) {
          duplicateSeqs.add(seq);
          continue;
        }
        const item = commentaryItemSchema.safeParse(raw);
        if (item.success) itemsBySeq.set(seq, item.data);
        else invalidSeqs.add(seq);
      }

      const finalResults: CommentaryGenerationResult[] = [];
      let generatedCount = 0;
      let fallbackCount = 0;

      for (const facts of factsList) {
        if (duplicateSeqs.has(facts.seq)) {
          fallbackCount += 1;
          finalResults.push(buildFallbackResult(facts, 'duplicate_sequence', result.durationMs));
          continue;
        }

        const item = itemsBySeq.get(facts.seq);
        if (!item) {
          fallbackCount += 1;
          finalResults.push(
            buildFallbackResult(
              facts,
              invalidSeqs.has(facts.seq) ? 'invalid_schema' : 'missing_sequence',
              result.durationMs,
            ),
          );
          continue;
        }

        const validated = validateAndRenderCommentary(item, facts);
        if (!validated.ok) {
          fallbackCount += 1;
          finalResults.push(buildFallbackResult(facts, 'factual_mismatch', result.durationMs));
          continue;
        }

        generatedCount += 1;
        finalResults.push({
          matchId: facts.matchId,
          cycleNumber: facts.cycleNumber,
          seq: facts.seq,
          text: validated.text,
          source: 'ai',
          outcome: 'generated',
          style: item.style,
          retryable: false,
          durationMs: result.durationMs,
        });
      }

      deps.logger?.debug(
        {
          matchId: factsList[0]?.matchId,
          requestedCount: factsList.length,
          generatedCount,
          fallbackCount,
          durationMs: result.durationMs,
        },
        'AI commentary batch processed',
      );

      return finalResults;
    } finally {
      activeCount = Math.max(0, activeCount - 1);
    }
  }

  return {
    async generateForDelivery(
      ball: PublicBall,
      teamContext?: CommentaryTeamContext,
    ): Promise<CommentaryGenerationResult> {
      const [res] = await this.generateForBatch([ball], teamContext);
      if (!res) {
        throw new Error('Commentary generation produced no result.');
      }
      return res;
    },

    async generateForBatch(
      balls: readonly PublicBall[],
      teamContext?: CommentaryTeamContext,
    ): Promise<CommentaryGenerationResult[]> {
      if (balls.length === 0) {
        return [];
      }

      // Guard against mixing matches or duplicate sequence numbers inside one batch.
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
        const chunkResults = await processSingleChunk(chunk, teamContext);
        outputs.push(...chunkResults);
      }
      return outputs;
    },
  };
}

export function createConfiguredCommentaryService(params: {
  readonly config: AppConfig;
  readonly pool?: Pool;
  readonly logger?: Logger;
  readonly aiCoordinator?: AiCoordinator;
}): CommentaryService {
  const { config, pool, logger, aiCoordinator } = params;
  if (config.aiCommentaryProvider === 'cloudflare') {
    let infer:
      | ReturnType<typeof createCloudflareProvider>
      | undefined;
    if (config.aiCommentaryEnabled && config.cloudflareAccountId && config.cloudflareApiToken) {
      try {
        infer = createCloudflareProvider({
          accountId: config.cloudflareAccountId,
          apiToken: config.cloudflareApiToken,
          model: config.cloudflareAiModel,
          timeoutMs: config.aiCommentaryTimeoutMs,
        });
      } catch (err) {
        logger?.warn(
          { err },
          'Invalid Cloudflare Workers AI configuration; falling back to deterministic commentary',
        );
      }
    }
    const budget = pool
      ? createCloudflareNeuronBudget(pool, config.cloudflareDailyNeuronLimit)
      : undefined;
    return createCloudflareGraniteCommentaryService({
      enabled: config.aiCommentaryEnabled,
      infer,
      budget,
      timeoutMs: config.aiCommentaryTimeoutMs,
      maxConcurrency: config.aiCommentaryMaxConcurrency,
      maxBatchSize: config.aiCommentaryBatchSize,
      logger,
    });
  }

  const rawProvider =
    config.aiProvider === 'gemini' && config.geminiApiKey
      ? createGeminiProvider({ apiKey: config.geminiApiKey })
      : undefined;
  const provider =
    rawProvider && aiCoordinator
      ? aiCoordinator.wrapProvider(rawProvider, 'commentary')
      : rawProvider;

  return createCommentaryService({
    provider,
    enabled: config.aiCommentaryEnabled && config.aiProvider === 'gemini',
    model: config.aiCommentaryModel,
    timeoutMs: config.aiCommentaryTimeoutMs,
    maxConcurrency: config.aiCommentaryMaxConcurrency,
    maxBatchSize: config.aiCommentaryBatchSize,
    logger,
  });
}
