import type { ExtrasType } from '@krikbuzz/shared';
import type { DeliveryLength, ShotType, WicketType } from '../cricket/types.js';

export type CommentaryOutcome =
  | 'dot'
  | 'single'
  | 'two'
  | 'three'
  | 'four_non_boundary'
  | 'four'
  | 'six'
  | 'wicket'
  | 'wide'
  | 'no_ball'
  | 'bye'
  | 'leg_bye'
  | 'other';

export type CommentaryStyle = 'calm' | 'crisp' | 'excited' | 'dramatic';

export interface CommentaryTeamContext {
  readonly teamA: string;
  readonly teamB: string;
}

export interface CommentaryFacts {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly seq: number;
  readonly innings: 1 | 2;
  readonly label: string;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly batterName: string;
  readonly bowlerName: string;
  readonly hasTrustedBatterName: boolean;
  readonly hasTrustedBowlerName: boolean;
  readonly runsOffBat: number;
  readonly penaltyRuns: number;
  readonly runsRun: number;
  readonly boundary: 4 | 6 | null;
  readonly extras: number;
  readonly extrasType: ExtrasType | null;
  readonly totalRuns: number;
  readonly isLegal: boolean;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly isFreeHit: boolean;
  readonly scoreAfterRuns: number;
  readonly scoreAfterWickets: number;
  readonly scoreAfterOvers: string;
  readonly outcome: CommentaryOutcome;
  readonly tracking: {
    readonly speedKmh: number;
    readonly length: DeliveryLength;
    readonly shotType: ShotType | null;
  } | null;
}

export type CommentaryFailureReason =
  | 'disabled'
  | 'missing_api_key'
  | 'invalid_model'
  | 'timeout'
  | 'network_error'
  | 'rate_limited'
  | 'auth_error'
  | 'bad_request'
  | 'provider_error'
  | 'empty_response'
  | 'safety_blocked'
  | 'unsupported_finish_reason'
  | 'invalid_json'
  | 'invalid_schema'
  | 'missing_sequence'
  | 'duplicate_sequence'
  | 'unknown_sequence'
  | 'factual_mismatch'
  | 'concurrency_saturated';

export interface CommentaryGenerationResult {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly seq: number;
  readonly text: string;
  readonly source: 'ai' | 'fallback';
  readonly outcome: 'generated' | 'fallback';
  readonly style?: CommentaryStyle;
  readonly failureReason?: CommentaryFailureReason;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly durationMs: number;
}

export interface CommentaryUpdateEvent {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly commentarySeq: number;
  readonly ballSeq: number;
  readonly commentary: string;
  readonly commentaryStatus: 'ready' | 'failed';
  readonly source: 'ai' | 'fallback';
}

export type CommentaryUpdateListener = (event: CommentaryUpdateEvent) => void | Promise<void>;

export interface CommentaryWorkerStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly activeBatches: number;
  readonly configuredConcurrency: number;
  readonly configuredBatchSize: number;
  readonly pendingJobs: number;
  readonly leasedJobs: number;
  readonly retryJobs: number;
  readonly oldestPendingAgeMs: number | null;
  readonly completedAiCount: number;
  readonly terminalFallbackCount: number;
  readonly providerFailureCount: number;
  readonly providerCooldownUntil: string | null;
  readonly lastSuccessfulGenerationAt: string | null;
  readonly latestCommentarySeq: number;
}
