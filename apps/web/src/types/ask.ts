export type AskResponseStatus =
  | 'answered'
  | 'unsupported'
  | 'unavailable'
  | 'clarification_required';

export type AskInterpretationSource = 'deterministic' | 'gemini' | 'fallback';

export type AskEvidenceType =
  | 'player'
  | 'team'
  | 'comparison'
  | 'delivery'
  | 'over'
  | 'partnership'
  | 'stat';

export interface AskContextHint {
  readonly cycleNumber?: number;
  readonly playerId?: string;
  readonly teamId?: 'india' | 'australia';
  readonly innings?: 1 | 2;
}

export interface AskEvidenceStat {
  readonly label: string;
  readonly value: string;
}

export interface AskEvidenceCard {
  readonly type: AskEvidenceType | string;
  readonly label: string;
  readonly sublabel?: string;
  readonly stats: readonly AskEvidenceStat[];
}

export interface AskMatchResponse {
  readonly answer: string;
  readonly status: AskResponseStatus;
  readonly intent: string;
  readonly matchId: string;
  readonly cycleNumber: number | null;
  readonly innings: 1 | 2 | null;
  readonly asOfSeq: number;
  readonly source: 'match_data' | 'unavailable';
  readonly interpretation: AskInterpretationSource;
  readonly evidence: readonly AskEvidenceCard[];
  readonly suggestions: readonly string[];
  readonly context?: AskContextHint;
}

export interface AskQuestionRequest {
  readonly question: string;
  readonly context?: AskContextHint;
}

export interface AskTurnError {
  readonly kind: 'validation' | 'unauthorized' | 'not_found' | 'rate_limited' | 'timeout' | 'network' | 'server' | 'malformed';
  readonly message: string;
  readonly retryable: boolean;
}

export interface ConversationTurn {
  readonly id: string;
  readonly matchId: string;
  readonly question: string;
  readonly requestContext?: AskContextHint;
  readonly submittedAt: string;
  readonly submittedCycleNumber: number | null;
  readonly status: 'pending' | 'complete' | 'error' | 'cancelled';
  readonly response?: AskMatchResponse;
  readonly error?: AskTurnError;
  readonly isRefreshed?: boolean;
}
