import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.js';
import { createGeminiProvider, type AiCoordinator, type AiTextProvider } from '../ai/index.js';
import { buildDeterministicInningsSummary } from './innings-summary.fallback.js';
import type {
  InningsHighlight,
  InningsSummaryFacts,
  InningsSummarySource,
  InningsSummaryStatistics,
} from './innings-summary.types.js';
import {
  buildEditorialChoices,
  geminiSummaryJsonSchema,
  validateGeminiInningsSummary,
} from './innings-summary.validator.js';

export interface InningsSummaryGenerationOutcome {
  readonly status: 'ready' | 'fallback';
  readonly source: InningsSummarySource;
  readonly headline: string;
  readonly summary: string;
  readonly highlights: readonly InningsHighlight[];
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly errorCode: string | null;
}

export interface InningsSummaryService {
  readonly generateRecap: (params: {
    readonly statistics: InningsSummaryStatistics;
    readonly facts: InningsSummaryFacts;
    readonly baseHighlights: readonly InningsHighlight[];
  }) => Promise<InningsSummaryGenerationOutcome>;
}

export interface InningsSummaryServiceDeps {
  readonly provider: AiTextProvider | null;
  readonly logger: Logger;
  readonly enabled: boolean;
  readonly model: string;
  readonly timeoutMs: number;
}

const SYSTEM_INSTRUCTION = [
  'Compose a concise cricket report from the supplied verified copy.',
  'Select the most informative headline and order three distinct details into a coherent narrative.',
  'The score and result are always printed first. Prefer standout batting, bowling and partnerships.',
  'Choose each highlight title style to avoid repetition. Return only the specified JSON keys.',
].join(' ');

export function createInningsSummaryService(
  deps: InningsSummaryServiceDeps,
): InningsSummaryService {
  async function generateRecap(params: {
    readonly statistics: InningsSummaryStatistics;
    readonly facts: InningsSummaryFacts;
    readonly baseHighlights: readonly InningsHighlight[];
  }): Promise<InningsSummaryGenerationOutcome> {
    const fallback = buildDeterministicInningsSummary({
      statistics: params.statistics,
      highlights: params.baseHighlights,
    });

    if (!deps.enabled || !deps.provider) {
      return {
        status: 'fallback',
        source: 'deterministic',
        headline: fallback.headline,
        summary: fallback.summary,
        highlights: fallback.highlights,
        retryable: false,
        errorCode: deps.enabled ? 'PROVIDER_UNAVAILABLE' : 'SUMMARY_AI_DISABLED',
      };
    }

    const promptPayload = buildEditorialChoices(params.statistics, params.baseHighlights);

    const result = await deps.provider.generateStructuredJson({
      model: deps.model,
      systemInstruction: SYSTEM_INSTRUCTION,
      userText: JSON.stringify(promptPayload),
      responseJsonSchema: geminiSummaryJsonSchema,
      timeoutMs: deps.timeoutMs,
      temperature: 0.3,
      maxOutputTokens: 512,
    });

    if (!result.ok) {
      deps.logger.warn(
        {
          matchId: params.statistics.matchId,
          cycleNumber: params.statistics.cycleNumber,
          innings: params.statistics.innings,
          reason: result.reason,
          statusCode: result.statusCode,
          finishReason: result.finishReason,
        },
        'Innings summary Gemini request failed; falling back',
      );
      return {
        status: 'fallback',
        source: 'deterministic',
        headline: fallback.headline,
        summary: fallback.summary,
        highlights: fallback.highlights,
        retryable:
          result.reason === 'timeout' ||
          result.reason === 'network_error' ||
          result.reason === 'rate_limited' ||
          result.reason === 'provider_error',
        retryAfterMs: result.retryAfterMs,
        errorCode: result.reason.toUpperCase(),
      };
    }

    const validated = validateGeminiInningsSummary({
      rawJsonText: result.rawJsonText,
      facts: params.facts,
      statistics: params.statistics,
      baseHighlights: params.baseHighlights,
    });

    if (!validated.ok) {
      deps.logger.warn(
        {
          matchId: params.statistics.matchId,
          cycleNumber: params.statistics.cycleNumber,
          innings: params.statistics.innings,
          reasonCode: validated.reasonCode,
        },
        'Innings summary Gemini output rejected by factual guardrail',
      );
      return {
        status: 'fallback',
        source: 'deterministic',
        headline: fallback.headline,
        summary: fallback.summary,
        highlights: fallback.highlights,
        retryable: false,
        errorCode: validated.reasonCode,
      };
    }

    return {
      status: 'ready',
      source: 'gemini',
      headline: validated.headline,
      summary: validated.summary,
      highlights: validated.highlights,
      retryable: false,
      errorCode: null,
    };
  }

  return { generateRecap };
}

export function createConfiguredInningsSummaryService(params: {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly aiCoordinator?: AiCoordinator;
}): InningsSummaryService {
  const { config, logger, aiCoordinator } = params;
  const rawProvider =
    config.aiProvider === 'gemini' && config.geminiApiKey
      ? createGeminiProvider({ apiKey: config.geminiApiKey })
      : null;
  const provider =
    rawProvider && aiCoordinator
      ? aiCoordinator.wrapProvider(rawProvider, 'innings_summary')
      : rawProvider;

  if (!config.inningsSummaryEnabled || !provider) {
    logger.warn(
      { reason: !config.inningsSummaryEnabled ? 'SUMMARY_AI_DISABLED' : 'PROVIDER_UNAVAILABLE' },
      'Innings summaries will use deterministic highlights',
    );
  }

  return createInningsSummaryService({
    provider,
    logger,
    enabled: config.inningsSummaryEnabled && config.aiProvider === 'gemini',
    model: config.inningsSummaryModel,
    timeoutMs: config.inningsSummaryTimeoutMs,
  });
}
