import type { PublicBall } from '../types/liveMatch';
import { normalizeChatInput } from './chatHelpers';
import { getTeamAbbreviation } from './format';

export interface DeliveryReactionSnapshot {
  readonly seq: number;
  readonly label: string;
  readonly over: number;
  readonly isWicket: boolean;
  readonly isFreeHit: boolean;
  readonly boundary: 4 | 6 | null;
  readonly isLegal: boolean;
  readonly totalRuns: number;
  readonly legalBallsAfter: number;
}

export interface ChatDeliveryReference {
  readonly ballSeq: number;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly label: string;
  readonly battingTeamAbbr: string;
  readonly outcomeLabel: string;
  readonly batterName: string | null;
  readonly scoreText: string;
  readonly prefix: string;
  readonly deliverySnapshot: DeliveryReactionSnapshot;
}

function getOutcomeLabel(ball: PublicBall): string {
  if (ball.isWicket && !ball.isFreeHit) return 'WICKET';
  if (ball.boundary === 6) return 'SIX';
  if (ball.boundary === 4) return 'FOUR';
  if (ball.extrasType === 'wide') return 'WIDE';
  if (ball.extrasType === 'no_ball') return 'NO BALL';
  if (ball.totalRuns === 0) return 'DOT';
  return `${ball.totalRuns} ${ball.totalRuns === 1 ? 'RUN' : 'RUNS'}`;
}

export function createDeliveryReference(params: {
  readonly ball: PublicBall;
  readonly battingTeam: string;
  readonly batterName: string | null;
}): ChatDeliveryReference {
  const { ball, battingTeam, batterName } = params;
  const abbr = getTeamAbbreviation(battingTeam);
  const outcomeLabel = getOutcomeLabel(ball);
  const scoreText = `${battingTeam} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`;
  const prefix = `[C${ball.cycleNumber} · ${abbr} · ${ball.label} · ${outcomeLabel}]`;

  return {
    ballSeq: ball.seq,
    cycleId: ball.cycleId,
    cycleNumber: ball.cycleNumber,
    innings: ball.innings,
    label: ball.label,
    battingTeamAbbr: abbr,
    outcomeLabel,
    batterName,
    scoreText,
    prefix,
    deliverySnapshot: {
      seq: ball.seq,
      label: ball.label,
      over: ball.over,
      isWicket: ball.isWicket,
      isFreeHit: ball.isFreeHit,
      boundary: ball.boundary,
      isLegal: ball.isLegal,
      totalRuns: ball.totalRuns,
      legalBallsAfter: ball.scoreAfter.legalBalls,
    },
  };
}

export function composeReferencedText(
  reference: ChatDeliveryReference | null,
  draftText: string,
): string {
  if (!reference) return draftText;
  const trimmed = draftText.trim();
  return trimmed.length > 0 ? `${reference.prefix} ${trimmed}` : reference.prefix;
}

export function getReferencedDraftCodePointLength(
  reference: ChatDeliveryReference | null,
  draftText: string,
): number {
  return normalizeChatInput(composeReferencedText(reference, draftText)).codePointLength;
}
