import type { LiveScoreOverlay } from '../../../utils/liveMatchReducer';
import type { PublicBall, ScorecardResponse } from '../../../types/liveMatch';

export interface StadiumLiveState {
  readonly battingTeam: string | null;
  readonly bowlingTeam: string | null;
  readonly runs: number | null;
  readonly wickets: number | null;
  readonly overs: string | null;
  readonly currentOverRuns: number;
  readonly lastBall: PublicBall | null;
  readonly status: string | null;
  readonly cycleNumber: number | null;
}

export function getStadiumLiveState({
  matchId,
  cycleId,
  liveDeliveries,
  scorecard,
  liveOverlay,
}: {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly liveDeliveries: readonly PublicBall[];
  readonly liveOverlay?: LiveScoreOverlay | null;
  readonly scorecard: ScorecardResponse | null;
}): StadiumLiveState {
  const currentInnings = scorecard?.currentInnings ?? null;
  const overlay = liveOverlay?.cycleId === cycleId ? liveOverlay : null;
  const lastBall =
    [...liveDeliveries]
      .reverse()
      .find(
        (ball) =>
          ball.matchId === matchId &&
          ball.cycleId === cycleId &&
          ball.innings === (overlay?.innings ?? currentInnings?.inningsNumber),
      ) ?? null;
  return {
    battingTeam:
      overlay && scorecard
        ? overlay.innings === 1
          ? scorecard.match.teamA
          : scorecard.match.teamB
        : (currentInnings?.battingTeam ?? scorecard?.match.teamA ?? null),
    bowlingTeam:
      overlay && scorecard
        ? overlay.innings === 1
          ? scorecard.match.teamB
          : scorecard.match.teamA
        : (currentInnings?.bowlingTeam ?? scorecard?.match.teamB ?? null),
    runs: overlay?.runs ?? currentInnings?.runs ?? null,
    wickets: overlay?.wickets ?? currentInnings?.wickets ?? null,
    overs: overlay?.overs ?? currentInnings?.overs ?? null,
    currentOverRuns:
      currentInnings?.currentOverDeliveries.reduce((sum, ball) => sum + ball.totalRuns, 0) ?? 0,
    lastBall,
    status: scorecard?.match.status ?? null,
    cycleNumber: scorecard?.match.cycleNumber ?? null,
  };
}
