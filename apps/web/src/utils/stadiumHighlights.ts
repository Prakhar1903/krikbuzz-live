import type { MatchResult, PublicBall } from '../types/liveMatch';
import type { PresetId } from './stadiumPresets';

export interface StadiumHighlightMoment {
  readonly seq: number;
  readonly innings: 1 | 2;
  readonly label: string;
  readonly batterId: string;
  readonly kind: 'match_winner' | 'wicket' | 'six' | 'four';
  readonly title: string;
  readonly scoreAfterText: string;
  readonly ball: PublicBall;
}

/**
 * 13.1 Optional broadcast direction preset selector.
 * Keeps ordinary deliveries calm (bowler_end or broadcast) and uses aerial sparingly for boundaries.
 */
export function selectDirectorPreset(
  ball: Pick<PublicBall, 'isWicket' | 'boundary' | 'totalRuns'> | null | undefined,
  isReplay: boolean,
): PresetId {
  if (!ball) return 'broadcast';
  if (ball.boundary === 6) return 'aerial';
  if (ball.boundary === 4) return isReplay ? 'batter_end' : 'aerial';
  if (ball.isWicket) return isReplay ? 'batter_end' : 'bowler_end';
  return isReplay ? 'bowler_end' : 'broadcast';
}

/**
 * 13.4 Deterministic shortlist of up to 6 distinct verified moments from current-cycle history.
 * Never invents shots, fielders, distances, or commentary lines.
 */
export function buildStadiumHighlights(
  balls: readonly PublicBall[],
  result: MatchResult | null,
  playerNamesById?: ReadonlyMap<string, string>,
): StadiumHighlightMoment[] {
  if (balls.length === 0) return [];
  const ordered = [...balls].sort((a, b) => a.seq - b.seq);
  const picked = new Map<number, StadiumHighlightMoment>();

  const formatMoment = (
    ball: PublicBall,
    kind: StadiumHighlightMoment['kind'],
  ): StadiumHighlightMoment => {
    const batterName = playerNamesById?.get(ball.batterId) ?? ball.batterId;
    const outcome =
      kind === 'match_winner'
        ? 'Match-deciding delivery'
        : ball.isWicket
          ? `Wicket (${ball.wicketType ?? 'out'})`
          : ball.boundary === 6
            ? 'Six'
            : 'Four';
    return {
      seq: ball.seq,
      innings: ball.innings,
      label: ball.label,
      batterId: ball.batterId,
      kind,
      title: `Inn ${ball.innings} · ${ball.label} · ${batterName} · ${outcome}`,
      scoreAfterText: `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`,
      ball,
    };
  };

  // 1. Verified match-deciding delivery if match is completed
  if (result && ordered.length > 0) {
    const finalBall = ordered[ordered.length - 1]!;
    picked.set(finalBall.seq, formatMoment(finalBall, 'match_winner'));
  }

  // 2. Prioritize wickets (newest first, up to 3)
  for (let i = ordered.length - 1; i >= 0 && picked.size < 6; i -= 1) {
    const b = ordered[i]!;
    if (b.isWicket && !picked.has(b.seq)) {
      picked.set(b.seq, formatMoment(b, 'wicket'));
      if ([...picked.values()].filter((m) => m.kind === 'wicket').length >= 3) break;
    }
  }

  // 3. Sixes (newest first)
  for (let i = ordered.length - 1; i >= 0 && picked.size < 6; i -= 1) {
    const b = ordered[i]!;
    if (b.boundary === 6 && !picked.has(b.seq)) {
      picked.set(b.seq, formatMoment(b, 'six'));
    }
  }

  // 4. Fours (newest first)
  for (let i = ordered.length - 1; i >= 0 && picked.size < 6; i -= 1) {
    const b = ordered[i]!;
    if (b.boundary === 4 && !picked.has(b.seq)) {
      picked.set(b.seq, formatMoment(b, 'four'));
    }
  }

  // Present chronologically for coherent highlight playback
  return Array.from(picked.values()).sort((a, b) => a.seq - b.seq);
}
