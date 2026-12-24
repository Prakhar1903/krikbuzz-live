import type {
  InningsEndReason,
  InningsPhase,
  MatchResult,
  TeamId,
} from '../cricket/types.js';

export const INNINGS_SUMMARY_SCHEMA_VERSION = 1;

export type InningsSummaryStatus = 'pending' | 'processing' | 'ready' | 'fallback';

export type InningsSummarySource = 'gemini' | 'deterministic';

export type InningsHighlightCategory =
  | 'batting'
  | 'bowling'
  | 'partnership'
  | 'momentum'
  | 'result'
  | 'observation';

export interface InningsHighlightMetric {
  readonly label: string;
  readonly value: string;
}

export interface InningsHighlight {
  readonly id: string;
  readonly type: string;
  readonly category: InningsHighlightCategory;
  readonly title: string;
  readonly description: string;
  readonly primaryMetric: InningsHighlightMetric;
  readonly secondaryMetrics: readonly InningsHighlightMetric[];
  readonly playerIds: readonly string[];
  readonly startSeq?: number;
  readonly endSeq?: number;
  readonly overNumber?: number;
  readonly evidenceRefs: readonly string[];
}

export interface InningsBatterHighlightStats {
  readonly playerId: string;
  readonly name: string;
  readonly runs: number;
  readonly ballsFaced: number;
  readonly fours: number;
  readonly sixes: number;
  readonly strikeRate: string;
  readonly isOut: boolean;
}

export interface InningsBowlerHighlightStats {
  readonly playerId: string;
  readonly name: string;
  readonly wickets: number;
  readonly runsConceded: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly economy: string;
}

export interface InningsPartnershipSummary {
  readonly batterIds: readonly [string, string];
  readonly batterNames: readonly [string, string];
  readonly runs: number;
  readonly legalBalls: number;
  readonly positionLabel: string;
}

export interface InningsPhaseSummary {
  readonly phase: InningsPhase;
  readonly label: string;
  readonly oversRange: string;
  readonly startOver: number;
  readonly endOver: number;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly runRate: string;
  readonly boundaries: number;
  readonly isPartial: boolean;
}

export interface InningsOverDeliveryMarker {
  readonly seq: number;
  readonly label: string;
  readonly marker: string;
  readonly totalRuns: number;
  readonly isWicket: boolean;
  readonly isBoundary: boolean;
  readonly isLegal: boolean;
}

export interface InningsOverMomentum {
  readonly overNumber: number;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly cumulativeRuns: number;
  readonly cumulativeWickets: number;
  readonly boundaries: number;
  readonly startSeq: number;
  readonly endSeq: number;
  readonly isCompleted: boolean;
  readonly phase: InningsPhase;
  readonly deliveries: readonly InningsOverDeliveryMarker[];
}

export interface InningsExtrasSummary {
  readonly wides: number;
  readonly noBalls: number;
  readonly byes: number;
  readonly legByes: number;
  readonly total: number;
}

export interface InningsSummaryStatistics {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly battingTeamId: TeamId;
  readonly bowlingTeamId: TeamId;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly startSeq: number;
  readonly endSeq: number;
  readonly endReason: InningsEndReason;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly runRate: string;
  readonly fours: number;
  readonly sixes: number;
  readonly boundaryRuns: number;
  readonly dotBalls: number;
  readonly extras: InningsExtrasSummary;
  readonly topScorers: readonly InningsBatterHighlightStats[];
  readonly notableBatters: readonly InningsBatterHighlightStats[];
  readonly bestBowlers: readonly InningsBowlerHighlightStats[];
  readonly notableBowlers: readonly InningsBowlerHighlightStats[];
  readonly highestPartnership: InningsPartnershipSummary | null;
  readonly phases: readonly InningsPhaseSummary[];
  readonly target: number | null;
  readonly runsRequiredBeforeFinalBall: number | null;
  readonly ballsRemaining: number | null;
  readonly wicketsRemaining: number | null;
  readonly result: MatchResult | null;
}

export interface InningsSummaryFacts {
  readonly schemaVersion: number;
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly approvedPlayerNames: readonly string[];
  readonly approvedTeamNames: readonly string[];
  readonly placeholders: Readonly<Record<string, string>>;
  readonly allowedNumbers: readonly string[];
}

export interface PublicInningsSummary {
  readonly innings: 1 | 2;
  readonly status: InningsSummaryStatus;
  readonly source: InningsSummarySource | null;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly startSeq: number;
  readonly endSeq: number;
  readonly headline: string | null;
  readonly summary: string | null;
  readonly highlights: readonly InningsHighlight[];
  readonly statistics: InningsSummaryStatistics | null;
  readonly momentum: readonly InningsOverMomentum[];
  readonly generatedAt: string | null;
}

export interface InningsSummariesResponse {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly latestCompletedCycleNumber: number | null;
  readonly asOfSeq: number;
  readonly summaries: readonly PublicInningsSummary[];
}

export interface InningsSummaryUpdateEvent {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly endSeq: number;
  readonly status: 'ready' | 'fallback';
  readonly source: InningsSummarySource;
  readonly revision: number;
}
