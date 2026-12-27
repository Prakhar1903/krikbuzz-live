import type { ScorecardResponse } from '../types/liveMatch';
import type { PlayerProfileResponse } from '../types/players';

export function withLiveFigures(
  data: PlayerProfileResponse | null,
  id: string | null,
  card: ScorecardResponse,
) {
  if (!data || data.player.id !== id || data.match.cycleId !== card.match.cycleId) return null;
  const current = data.thisMatch;
  if (!current || card.match.latestSeq <= data.match.asOfSeq) return data;
  const live = card.currentInnings;
  const innings = live ? [live, ...card.completedInnings] : card.completedInnings;
  const bat = innings.flatMap((i) => i.battingScorecard).find((row) => row.playerId === id);
  const bowl = innings.flatMap((i) => i.bowlingScorecard).find((row) => row.playerId === id);
  const isAtCrease = live?.striker.id === id || live?.nonStriker.id === id;
  return {
    ...data,
    match: { ...data.match, asOfSeq: card.match.latestSeq },
    thisMatch: {
      ...current,
      isAtCrease,
      isOnStrike: live?.striker.id === id,
      isCurrentBowler: live?.currentBowler.id === id,
      batting: bat
        ? {
            ...current.batting,
            ...bat,
            didBat: isAtCrease || bat.isOut || bat.ballsFaced > 0 || current.batting.didBat,
          }
        : current.batting,
      bowling: bowl
        ? {
            ...bowl,
            didBowl: Boolean(
              bowl.legalBalls || bowl.wides || bowl.noBalls || current.bowling.didBowl,
            ),
          }
        : current.bowling,
    },
  };
}
