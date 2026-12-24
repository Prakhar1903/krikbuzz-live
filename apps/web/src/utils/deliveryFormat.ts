import type { ExtrasType } from '@krikbuzz/shared';
import type { PublicBall, WicketType } from '../types/liveMatch';

export type DeliveryTone =
  | 'dot'
  | 'run'
  | 'four'
  | 'six'
  | 'wicket'
  | 'extra'
  | 'bye';

export interface DeliveryMarkerDisplay {
  readonly symbol: string;
  readonly tone: DeliveryTone;
  readonly ariaLabel: string;
}

export interface OverSummaryInfo {
  readonly overNumber: number;
  readonly displayOverNumber: number;
  readonly totalRuns: number;
  readonly wickets: number;
  readonly legalBallsCount: number;
  readonly endScoreRuns: number;
  readonly endScoreWickets: number;
  readonly deliveries: readonly PublicBall[];
  readonly isComplete: boolean;
}

const WICKET_LABELS: Record<WicketType, string> = {
  bowled: 'Bowled',
  caught: 'Caught',
  lbw: 'LBW',
};

const EXTRAS_LABELS: Record<ExtrasType, string> = {
  wide: 'Wide',
  no_ball: 'No-ball',
  bye: 'Bye',
  leg_bye: 'Leg-bye',
  penalty: 'Penalty',
};

export function getDeliveryMarker(ball: Pick<
  PublicBall,
  | 'label'
  | 'totalRuns'
  | 'runsOffBat'
  | 'extras'
  | 'extrasType'
  | 'isWicket'
  | 'wicketType'
  | 'boundary'
  | 'isLegal'
>): DeliveryMarkerDisplay {
  if (ball.isWicket) {
    const wLabel = ball.wicketType ? WICKET_LABELS[ball.wicketType] : 'Wicket';
    return {
      symbol: 'W',
      tone: 'wicket',
      ariaLabel: `Over ${ball.label}: Wicket, ${wLabel}`,
    };
  }

  if (ball.extrasType === 'wide') {
    const symbol = ball.extras > 1 ? `Wd+${ball.extras - 1}` : 'Wd';
    return {
      symbol,
      tone: 'extra',
      ariaLabel: `Over ${ball.label}: Wide, ${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'}`,
    };
  }

  if (ball.extrasType === 'no_ball') {
    const symbol = ball.runsOffBat > 0 ? `Nb+${ball.runsOffBat}` : 'Nb';
    return {
      symbol,
      tone: 'extra',
      ariaLabel: `Over ${ball.label}: No-ball, ${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'}`,
    };
  }

  if (ball.extrasType === 'bye') {
    return {
      symbol: `${ball.extras}B`,
      tone: 'bye',
      ariaLabel: `Over ${ball.label}: ${ball.extras} ${ball.extras === 1 ? 'bye' : 'byes'}`,
    };
  }

  if (ball.extrasType === 'leg_bye') {
    return {
      symbol: `${ball.extras}Lb`,
      tone: 'bye',
      ariaLabel: `Over ${ball.label}: ${ball.extras} ${ball.extras === 1 ? 'leg-bye' : 'leg-byes'}`,
    };
  }

  if (ball.boundary === 6 || ball.runsOffBat === 6) {
    return {
      symbol: '6',
      tone: 'six',
      ariaLabel: `Over ${ball.label}: Six runs`,
    };
  }

  if (ball.boundary === 4 || ball.runsOffBat === 4) {
    return {
      symbol: '4',
      tone: 'four',
      ariaLabel: `Over ${ball.label}: Four runs`,
    };
  }

  if (ball.totalRuns === 0) {
    return {
      symbol: '•',
      tone: 'dot',
      ariaLabel: `Over ${ball.label}: Dot ball`,
    };
  }

  return {
    symbol: String(ball.totalRuns),
    tone: 'run',
    ariaLabel: `Over ${ball.label}: ${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'}`,
  };
}

export function formatFactualCommentary(ball: PublicBall): {
  readonly text: string;
  readonly isAiGenerated: boolean;
} {
  if (ball.commentaryStatus === 'ready' && ball.commentary && ball.commentary.trim().length > 0) {
    return { text: ball.commentary.trim(), isAiGenerated: ball.commentarySource !== 'fallback' };
  }

  if (ball.commentaryStatus === 'failed' && ball.commentary && ball.commentary.trim().length > 0) {
    return { text: ball.commentary.trim(), isAiGenerated: false };
  }

  if (ball.isWicket) {
    const dismissal = ball.wicketType ? WICKET_LABELS[ball.wicketType] : 'Wicket';
    const runsNote =
      ball.totalRuns > 0 ? ` ${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'} added.` : '';
    return {
      text: `${dismissal}. The batter is dismissed.${runsNote}`,
      isAiGenerated: false,
    };
  }

  if (ball.extrasType === 'wide') {
    const extraWord = ball.totalRuns === 1 ? 'extra' : 'extras';
    return {
      text: `Wide. ${ball.totalRuns} ${extraWord}.`,
      isAiGenerated: false,
    };
  }

  if (ball.extrasType === 'no_ball') {
    if (ball.runsOffBat === 0) {
      return {
        text: 'No-ball. One extra and a free hit next.',
        isAiGenerated: false,
      };
    }
    const batWord = ball.runsOffBat === 1 ? 'run' : 'runs';
    return {
      text: `No-ball. ${ball.runsOffBat} ${batWord} off the bat, ${ball.totalRuns} runs in total. Free hit next.`,
      isAiGenerated: false,
    };
  }

  if (ball.extrasType === 'bye' || ball.extrasType === 'leg_bye') {
    const label = EXTRAS_LABELS[ball.extrasType];
    const unit = ball.extras === 1 ? 'extra' : 'extras';
    return {
      text: `${label}. ${ball.extras} ${unit}.`,
      isAiGenerated: false,
    };
  }

  if (ball.boundary === 6) {
    return { text: 'Six runs off the bat.', isAiGenerated: false };
  }
  if (ball.boundary === 4) {
    return { text: 'Four runs off the bat.', isAiGenerated: false };
  }
  if (ball.totalRuns === 0) {
    return { text: 'No run.', isAiGenerated: false };
  }
  if (ball.totalRuns === 1) {
    return { text: 'Single taken.', isAiGenerated: false };
  }
  if (ball.totalRuns === 2) {
    return { text: 'Two runs taken.', isAiGenerated: false };
  }
  if (ball.totalRuns === 3) {
    return { text: 'Three runs taken.', isAiGenerated: false };
  }
  return { text: `${ball.totalRuns} runs scored.`, isAiGenerated: false };
}

export function buildCompletedOverSummaryMap(
  deliveriesOldestFirst: readonly PublicBall[],
  isFirstBallOfInningsIncluded: boolean,
): Map<number, OverSummaryInfo> {
  // Keyed by the seq of the last ball in each complete over.
  const result = new Map<number, OverSummaryInfo>();
  if (deliveriesOldestFirst.length === 0) return result;

  const seqSet = new Set<number>();
  const byOver = new Map<string, PublicBall[]>();
  for (const ball of deliveriesOldestFirst) {
    seqSet.add(ball.seq);
    const key = `${ball.cycleId}:${ball.innings}:${ball.over}`;
    const list = byOver.get(key);
    if (list) {
      list.push(ball);
    } else {
      byOver.set(key, [ball]);
    }
  }

  for (const rawBalls of byOver.values()) {
    const balls = [...rawBalls].sort((a, b) => a.seq - b.seq);
    const legalCount = balls.filter((b) => b.isLegal).length;
    if (legalCount !== 6) continue;

    // Verify contiguous sequence numbers within the over (no missing deliveries).
    let contiguous = true;
    for (let i = 1; i < balls.length; i += 1) {
      if (balls[i]!.seq !== balls[i - 1]!.seq + 1) {
        contiguous = false;
        break;
      }
    }
    if (!contiguous) continue;

    const first = balls[0]!;
    const last = balls[balls.length - 1]!;
    // An over is only provably complete if we have its first ball (ball === 1) AND
    // either it's the very start of the innings/match or the immediately preceding
    // delivery (first.seq - 1) is also in our loaded history (preventing missed leading extras).
    const hasPrecedingBoundary =
      (first.over === 0 && isFirstBallOfInningsIncluded &&
        (first.seq === 1 || first.scoreAfter.runs === first.totalRuns)) ||
      seqSet.has(first.seq - 1);
    if (first.ball !== 1 || !hasPrecedingBoundary) continue;

    const totalRuns = balls.reduce((acc, b) => acc + b.totalRuns, 0);
    const wickets = balls.reduce((acc, b) => acc + (b.isWicket ? 1 : 0), 0);

    result.set(last.seq, {
      overNumber: last.over,
      displayOverNumber: last.over + 1,
      totalRuns,
      wickets,
      legalBallsCount: legalCount,
      endScoreRuns: last.scoreAfter.runs,
      endScoreWickets: last.scoreAfter.wickets,
      deliveries: balls,
      isComplete: true,
    });
  }

  return result;
}

export function formatDismissalText(params: {
  readonly isOut: boolean;
  readonly dismissalType: WicketType | null;
  readonly bowlerName: string | null;
}): string {
  if (!params.isOut) {
    return 'Not out';
  }
  const bowler = params.bowlerName ? `b ${params.bowlerName}` : '';
  if (params.dismissalType === 'bowled') {
    return bowler || 'Bowled';
  }
  if (params.dismissalType === 'lbw') {
    return bowler ? `lbw ${bowler}` : 'LBW';
  }
  if (params.dismissalType === 'caught') {
    return bowler ? `Caught, ${bowler}` : 'Caught';
  }
  return bowler || 'Out';
}
