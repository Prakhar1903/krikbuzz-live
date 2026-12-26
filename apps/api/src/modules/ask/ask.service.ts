import { getMatchHighWaterSeq } from '../matches/matches.queries.js';
import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';
import { createGeminiProvider, type AiCoordinator } from '../ai/index.js';
import {
  createAskGeminiInterpreter,
  type AskGeminiInterpreter,
} from './ask.gemini.js';
import { tryDeterministicInterpret } from './ask.intents.js';
import { normalizeQuestion } from './ask.normalizer.js';
import { readAskMatchSnapshot } from './ask.repository.js';
import { computeAskAnswer, getAllMatchPlayers } from './ask.statistics.js';
import type {
  AskContextHint,
  AskInterpretationSource,
  AskMatchResponse,
  AskPlan,
} from './ask.types.js';

export interface AskServiceDeps {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly interpreter: AskGeminiInterpreter;
  readonly aiEnabled: boolean;
}

export interface AskService {
  askMatch: (params: {
    readonly matchId: string;
    readonly question: string;
    readonly context?: AskContextHint;
    readonly requestId?: string;
  }) => Promise<AskMatchResponse>;
}

// These answers only need the authoritative engine state. Default new intents
// to loading the active cycle so a missing history cannot look like zero runs.
const SNAPSHOT_ONLY = new Set<AskPlan['intent']>([
  'CURRENT_SCORE', 'MATCH_SITUATION', 'CURRENT_RUN_RATE', 'WICKETS_FALLEN',
  'OVERS_COMPLETED', 'BALLS_REMAINING', 'CURRENT_INNINGS', 'FIRST_INNINGS_SCORE',
  'RUNS_REQUIRED', 'REQUIRED_RUN_RATE', 'TARGET_RUNS', 'MATCH_WINNER', 'TOP_SCORER',
  'MOST_FOURS', 'MOST_SIXES', 'HIGHEST_STRIKE_RATE', 'UNSUPPORTED', 'AMBIGUOUS',
]);

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 200;

export function createAskService(deps: AskServiceDeps): AskService {
  const planCache = new Map<string, { readonly plan: AskPlan; readonly expiresAt: number }>();

  function getCachedPlan(key: string): AskPlan | null {
    const entry = planCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      planCache.delete(key);
      return null;
    }
    return entry.plan;
  }

  function setCachedPlan(key: string, plan: AskPlan): void {
    if (planCache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = planCache.keys().next().value;
      if (oldestKey) planCache.delete(oldestKey);
    }
    planCache.set(key, { plan, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  async function askMatch(params: {
    readonly matchId: string;
    readonly question: string;
    readonly context?: AskContextHint;
    readonly requestId?: string;
  }): Promise<AskMatchResponse> {
    const startedAt = performance.now();
    const norm = normalizeQuestion(params.question);
    const rosterNames = getAllMatchPlayers().map((p) => p.name);

    let plan = tryDeterministicInterpret(norm, params.context);
    let interpretation: AskInterpretationSource = 'deterministic';
    let providerDurationMs = 0;
    let providerRetryCount = 0;

    if (!plan) {
      const cacheKey = !params.context ? `${params.matchId}:${norm.normalized}` : null;
      const cached = cacheKey ? getCachedPlan(cacheKey) : null;
      if (cached) {
        plan = cached;
        interpretation = 'gemini';
      } else if (deps.aiEnabled) {
        // Do not spend provider quota on nonexistent matches.
        if (await getMatchHighWaterSeq(deps.pool, params.matchId) === null) {
          throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
        }
        const aiResult = await deps.interpreter.interpret({
          question: norm.raw,
          rosterNames,
          context: params.context,
        });
        providerDurationMs = aiResult.durationMs;
        providerRetryCount = aiResult.retryCount ?? 0;

        if (aiResult.ok) {
          plan = aiResult.plan;
          // Never render arbitrary provider text, including refusal explanations.
          if (plan.intent === 'UNSUPPORTED') plan = { ...plan, unsupportedReason: null };
          interpretation = 'gemini';
          if (cacheKey && plan.intent !== 'UNSUPPORTED' && plan.intent !== 'AMBIGUOUS') {
            setCachedPlan(cacheKey, plan);
          }
        } else {
          // Safe fallback: read snapshot for match existence + metadata, never guess statistics.
          const snapshot = await readAskMatchSnapshot(deps.pool, params.matchId, false);
          if (!snapshot) {
            throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" was not found.`);
          }
          deps.logger.warn(
            {
              requestId: params.requestId,
              matchId: params.matchId,
              fallbackReason: aiResult.reason,
              ...(aiResult.diagnosticCategory ? { diagnosticCategory: aiResult.diagnosticCategory } : {}),
              ...(aiResult.statusCode !== undefined ? { statusCode: aiResult.statusCode } : {}),
              retryCount: providerRetryCount,
              providerDurationMs,
              durationMs: Math.round(performance.now() - startedAt),
            },
            'Ask the Match AI interpretation unavailable',
          );
          return {
            answer:
              'I could not interpret that question right now because the AI interpreter is temporarily unavailable. Try asking a direct question such as "What is the current score?" or "Who is the top scorer?".',
            status: 'unavailable',
            intent: 'UNSUPPORTED',
            matchId: snapshot.matchId,
            cycleNumber: snapshot.cycleNumber,
            innings: snapshot.matchState?.currentInnings ?? null,
            asOfSeq: snapshot.asOfSeq,
            source: 'unavailable',
            interpretation: 'fallback',
            evidence: [],
            suggestions: [
              'What is the current score?',
              'Who is the top scorer?',
              'Who has taken the most wickets?',
            ],
          };
        }
      } else {
        plan = {
          intent: 'UNSUPPORTED',
          scope: 'MATCH',
          team: null,
          playerQuery: null,
          secondPlayerQuery: null,
          innings: null,
          over: null,
          window: null,
          unsupportedReason:
            'I could not match that phrasing without AI interpretation enabled. Try asking "What is the current score?", "Who is the top scorer?", or "Who has taken the most wickets?".',
        };
        interpretation = 'fallback';
      }
    }

    const snapshot = await readAskMatchSnapshot(deps.pool, params.matchId, !SNAPSHOT_ONLY.has(plan.intent));
    if (!snapshot) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" was not found.`);
    }

    // Revalidate follow-up context against the authoritative snapshot cycle.
    let effectivePlan = plan;
    const context = params.context;
    const referenced = context?.playerId
      ? getAllMatchPlayers().find((player) => player.id === context.playerId)
      : undefined;
    if (context && (
      (context.cycleNumber !== undefined && context.cycleNumber !== snapshot.cycleNumber) ||
      (context.playerId !== undefined && (!referenced || context.cycleNumber === undefined ||
        (context.teamId !== undefined && referenced.teamId !== context.teamId)))
    )) {
      effectivePlan = {
        ...effectivePlan,
        intent: 'AMBIGUOUS',
        playerQuery: null,
      };
    }

    const computed = computeAskAnswer(snapshot, effectivePlan);

    deps.logger.info(
      {
        requestId: params.requestId,
        matchId: snapshot.matchId,
        intent: computed.intent,
        interpretation,
        cycleNumber: snapshot.cycleNumber,
        asOfSeq: snapshot.asOfSeq,
        status: computed.status,
        providerDurationMs,
        ...(providerRetryCount > 0 ? { retryCount: providerRetryCount } : {}),
        durationMs: Math.round(performance.now() - startedAt),
      },
      'Ask the Match answered',
    );

    return {
      answer: computed.answer,
      status: computed.status,
      intent: computed.intent,
      matchId: snapshot.matchId,
      cycleNumber: snapshot.cycleNumber,
      innings: computed.innings,
      asOfSeq: snapshot.asOfSeq,
      source: 'match_data',
      interpretation,
      evidence: computed.evidence,
      suggestions: computed.suggestions,
      ...(computed.context ? { context: computed.context } : {}),
    };
  }

  return { askMatch };
}

export function createConfiguredAskService(params: {
  readonly config: AppConfig;
  readonly pool: Pool;
  readonly logger: Logger;
  readonly aiCoordinator?: AiCoordinator;
}): AskService {
  const useGemini =
    params.config.askAiEnabled &&
    params.config.aiProvider === 'gemini' &&
    Boolean(params.config.geminiApiKey);

  const rawProvider = createGeminiProvider({
    apiKey: useGemini ? params.config.geminiApiKey : undefined,
  });
  const provider = params.aiCoordinator
    ? params.aiCoordinator.wrapProvider(rawProvider, 'ask')
    : rawProvider;

  const interpreter = createAskGeminiInterpreter({
    provider,
    model: params.config.askAiModel,
    timeoutMs: params.config.askAiTimeoutMs,
    maxConcurrency: params.config.askAiMaxConcurrency,
    logger: params.logger,
  });

  return createAskService({
    pool: params.pool,
    logger: params.logger,
    interpreter,
    aiEnabled: useGemini,
  });
}
