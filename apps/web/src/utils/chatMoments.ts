import type { PublicBall, ScorecardResponse, WicketType } from '../types/liveMatch';
import { getDeliveryMarker, type DeliveryMarkerDisplay } from './deliveryFormat';

export type ChatMomentKind =
  | 'match_complete'
  | 'innings_complete'
  | 'wicket'
  | 'team_milestone'
  | 'six'
  | 'four'
  | 'over_complete';

export const MOMENT_PRIORITY: Record<ChatMomentKind, number> = {
  match_complete: 7,
  innings_complete: 6,
  wicket: 5,
  team_milestone: 4,
  six: 3,
  four: 2,
  over_complete: 1,
};

export interface ChatMoment {
  readonly id: string;
  readonly matchId: string;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly ballSeq: number;
  readonly innings: 1 | 2;
  readonly label: string;
  readonly createdAt: string;
  readonly kind: ChatMomentKind;
  readonly heading: string;
  readonly detail: string;
  readonly scoreSnapshot: string;
  readonly battingTeam: string;
  readonly overMarkers?: readonly DeliveryMarkerDisplay[];
  readonly delivery: PublicBall;
}

export interface CompletedOverTrendItem {
  readonly overNumber: number;
  readonly displayOver: number;
  readonly totalRuns: number;
  readonly wickets: number;
}

const WICKET_LABELS: Record<WicketType, string> = {
  bowled: 'Bowled',
  caught: 'Caught',
  lbw: 'LBW',
};

const TEAM_MILESTONES = [50, 100, 150, 200, 250] as const;

/**
 * Resolves the authoritative batting team for a specific delivery without
 * hardcoding team names or mixing previous cycle/innings state.
 */
export function resolveDeliveryBattingTeam(
  ball: Pick<PublicBall, 'cycleId' | 'innings'>,
  scorecard: ScorecardResponse | null,
): string {
  if (!scorecard) {
    return `Innings ${ball.innings}`;
  }
  if (scorecard.match.cycleId === ball.cycleId) {
    const completed = scorecard.completedInnings.find((i) => i.inningsNumber === ball.innings);
    if (completed) return completed.battingTeam;
    if (scorecard.currentInnings?.inningsNumber === ball.innings) {
      return scorecard.currentInnings.battingTeam;
    }
  }
  return ball.innings === 2 ? scorecard.match.teamB : scorecard.match.teamA;
}

function formatScoreSnapshot(battingTeam: string, ball: PublicBall): string {
  return `${battingTeam} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`;
}

/**
 * Verifies that every delivery in an over (including any leading wides/no-balls
 * and middle deliveries) is present in the sorted active-cycle sequence stream.
 */
export function isOverProvablyComplete(
  overBalls: readonly PublicBall[],
  prevBallBeforeOver: PublicBall | undefined,
): boolean {
  if (overBalls.length < 6) return false;

  // 1. Contiguous sequence numbers across the entire over (no missing middle deliveries).
  for (let i = 1; i < overBalls.length; i += 1) {
    if (overBalls[i]!.seq !== overBalls[i - 1]!.seq + 1) {
      return false;
    }
  }

  const firstBall = overBalls[0]!;
  const lastBall = overBalls[overBalls.length - 1]!;

  // 2. Prove no leading wide/no-ball was dropped from the start of the bounded window.
  const startsAtMatchBeginning =
    firstBall.innings === 1 && firstBall.over === 0 && firstBall.seq === 1;
  const hasContiguousPredecessor =
    prevBallBeforeOver !== undefined &&
    prevBallBeforeOver.seq === firstBall.seq - 1 &&
    (prevBallBeforeOver.innings !== firstBall.innings ||
      prevBallBeforeOver.over !== firstBall.over);

  if (!startsAtMatchBeginning && !hasContiguousPredecessor) {
    return false;
  }

  // 3. Last ball must be legal and complete the 6th legal delivery of this over.
  const legalCount = overBalls.filter((b) => b.isLegal).length;
  return (
    lastBall.isLegal &&
    legalCount === 6 &&
    lastBall.scoreAfter.legalBalls === (lastBall.over + 1) * 6
  );
}

export function deriveCricketMoments(params: {
  readonly deliveries: readonly PublicBall[];
  readonly scorecard: ScorecardResponse | null;
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly activeCycleId: string | null;
}): ChatMoment[] {
  const { deliveries, scorecard, playerNamesById, activeCycleId } = params;
  if (!activeCycleId || deliveries.length === 0) return [];

  // Deduplicate by seq and restrict strictly to the active match cycle.
  const bySeq = new Map<number, PublicBall>();
  for (const ball of deliveries) {
    if (ball.cycleId === activeCycleId) {
      bySeq.set(ball.seq, ball);
    }
  }
  const sorted = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  if (sorted.length === 0) return [];

  // Group deliveries by (innings, over) and record the ball immediately preceding each over.
  const overGroups = new Map<string, { balls: PublicBall[]; prevBall: PublicBall | undefined }>();
  for (let i = 0; i < sorted.length; i += 1) {
    const ball = sorted[i]!;
    const key = `${ball.innings}:${ball.over}`;
    let group = overGroups.get(key);
    if (!group) {
      group = { balls: [], prevBall: i > 0 ? sorted[i - 1] : undefined };
      overGroups.set(key, group);
    }
    group.balls.push(ball);
  }

  const emittedMilestones = new Set<string>();
  const moments: ChatMoment[] = [];

  for (const ball of sorted) {
    const battingTeam = resolveDeliveryBattingTeam(ball, scorecard);
    const batterName = playerNamesById.get(ball.batterId) ?? null;
    const scoreSnapshot = formatScoreSnapshot(battingTeam, ball);
    // Derive exact pre-delivery score from the authoritative delivery snapshot so
    // missing earlier deliveries cannot create false milestone crossings.
    const runsBefore = Math.max(0, ball.scoreAfter.runs - ball.totalRuns);

    const isMatchComplete =
      scorecard !== null &&
      scorecard.match.cycleId === activeCycleId &&
      scorecard.match.status === 'completed' &&
      ball.seq === scorecard.match.latestSeq;

    const isInningsComplete =
      !isMatchComplete &&
      (ball.scoreAfter.wickets >= 10 || ball.scoreAfter.legalBalls >= 120);

    const isWicket = ball.isWicket && !ball.isFreeHit;

    let crossedMilestone: number | null = null;
    for (const m of TEAM_MILESTONES) {
      const mKey = `${ball.innings}:${m}`;
      if (runsBefore < m && ball.scoreAfter.runs >= m && !emittedMilestones.has(mKey)) {
        emittedMilestones.add(mKey);
        crossedMilestone = m;
      }
    }

    const isSix = ball.boundary === 6;
    const isFour = ball.boundary === 4;

    const overGroup = overGroups.get(`${ball.innings}:${ball.over}`);
    const isOverComplete =
      overGroup !== undefined &&
      ball.seq === overGroup.balls[overGroup.balls.length - 1]?.seq &&
      isOverProvablyComplete(overGroup.balls, overGroup.prevBall);

    let kind: ChatMomentKind | null = null;
    if (isMatchComplete) kind = 'match_complete';
    else if (isInningsComplete) kind = 'innings_complete';
    else if (isWicket) kind = 'wicket';
    else if (crossedMilestone !== null) kind = 'team_milestone';
    else if (isSix) kind = 'six';
    else if (isFour) kind = 'four';
    else if (isOverComplete) kind = 'over_complete';

    if (!kind) continue;

    let heading = '';
    let detail = '';
    let overMarkers: DeliveryMarkerDisplay[] | undefined;

    switch (kind) {
      case 'match_complete': {
        heading = 'MATCH COMPLETE';
        detail = scorecard?.result?.description ?? `${ball.scoreAfter.overs} overs`;
        break;
      }
      case 'innings_complete': {
        heading = `END OF ${battingTeam.toUpperCase()} INNINGS`;
        detail = `${ball.scoreAfter.overs} overs completed`;
        break;
      }
      case 'wicket': {
        heading = 'WICKET';
        const wType = ball.wicketType ? WICKET_LABELS[ball.wicketType] : 'Out';
        detail = batterName ? `${batterName} · ${wType}` : wType;
        break;
      }
      case 'team_milestone': {
        heading = `${battingTeam.toUpperCase()} REACH ${crossedMilestone}`;
        detail = `${ball.scoreAfter.overs} overs`;
        break;
      }
      case 'six': {
        heading = 'SIX';
        detail = batterName ?? 'Six runs off the bat';
        break;
      }
      case 'four': {
        heading = 'FOUR';
        detail = batterName ?? 'Four runs off the bat';
        break;
      }
      case 'over_complete': {
        const overBalls = overGroup!.balls;
        const overTotal = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
        const overWickets = overBalls.filter((b) => b.isWicket).length;
        heading = `END OF OVER ${ball.over + 1}`;
        detail = `${overTotal} ${overTotal === 1 ? 'run' : 'runs'}${
          overWickets > 0 ? ` · ${overWickets} ${overWickets === 1 ? 'wicket' : 'wickets'}` : ''
        }`;
        overMarkers = overBalls.map((b) => getDeliveryMarker(b));
        break;
      }
    }

    moments.push({
      id: `moment:${ball.matchId}:${ball.cycleId}:${ball.seq}:${kind}`,
      matchId: ball.matchId,
      cycleId: ball.cycleId,
      cycleNumber: ball.cycleNumber,
      ballSeq: ball.seq,
      innings: ball.innings,
      label: ball.label,
      createdAt: ball.createdAt,
      kind,
      heading,
      detail,
      scoreSnapshot,
      battingTeam,
      overMarkers,
      delivery: ball,
    });
  }

  return moments;
}

export function buildRecentCompletedOvers(params: {
  readonly deliveries: readonly PublicBall[];
  readonly activeCycleId: string | null;
  readonly inningsNumber: 1 | 2 | null;
  readonly maxOvers?: number;
}): CompletedOverTrendItem[] {
  const { deliveries, activeCycleId, inningsNumber, maxOvers = 5 } = params;
  if (!activeCycleId || inningsNumber === null || deliveries.length === 0) return [];

  const bySeq = new Map<number, PublicBall>();
  for (const ball of deliveries) {
    if (ball.cycleId === activeCycleId) {
      bySeq.set(ball.seq, ball);
    }
  }
  const sorted = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);

  const overMap = new Map<number, { balls: PublicBall[]; prevBall: PublicBall | undefined }>();
  for (let i = 0; i < sorted.length; i += 1) {
    const ball = sorted[i]!;
    if (ball.innings !== inningsNumber) continue;
    let group = overMap.get(ball.over);
    if (!group) {
      group = { balls: [], prevBall: i > 0 ? sorted[i - 1] : undefined };
      overMap.set(ball.over, group);
    }
    group.balls.push(ball);
  }

  const completed: CompletedOverTrendItem[] = [];
  const sortedOvers = Array.from(overMap.keys()).sort((a, b) => a - b);

  for (const overNum of sortedOvers) {
    const group = overMap.get(overNum)!;
    if (isOverProvablyComplete(group.balls, group.prevBall)) {
      completed.push({
        overNumber: overNum,
        displayOver: overNum + 1,
        totalRuns: group.balls.reduce((sum, b) => sum + b.totalRuns, 0),
        wickets: group.balls.filter((b) => b.isWicket).length,
      });
    }
  }

  return completed.slice(-maxOvers);
}
