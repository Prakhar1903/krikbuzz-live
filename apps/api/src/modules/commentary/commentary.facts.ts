import { DEMO_MATCH_CONFIG } from '../cricket/constants.js';
import { TEAMS, getPlayer } from '../cricket/teams.js';
import type { PublicBall } from '../simulator/simulator.types.js';
import type {
  CommentaryFacts,
  CommentaryOutcome,
  CommentaryTeamContext,
} from './commentary.types.js';

function resolvePlayerName(playerId: string, genericFallback: string): {
  readonly name: string;
  readonly trusted: boolean;
} {
  try {
    return { name: getPlayer(playerId).name, trusted: true };
  } catch {
    return { name: genericFallback, trusted: false };
  }
}

function resolveTeamsForInnings(
  innings: 1 | 2,
  context?: CommentaryTeamContext,
): { readonly battingTeam: string; readonly bowlingTeam: string } {
  const teamA = context?.teamA ?? TEAMS[DEMO_MATCH_CONFIG.battingFirstTeamId].name;
  const teamB = context?.teamB ?? TEAMS[DEMO_MATCH_CONFIG.chasingTeamId].name;
  return innings === 1
    ? { battingTeam: teamA, bowlingTeam: teamB }
    : { battingTeam: teamB, bowlingTeam: teamA };
}

export function classifyDeliveryOutcome(ball: PublicBall): CommentaryOutcome {
  if (ball.isWicket) return 'wicket';
  if (ball.extrasType === 'wide') return 'wide';
  if (ball.extrasType === 'no_ball') return 'no_ball';
  if (ball.extrasType === 'bye') return 'bye';
  if (ball.extrasType === 'leg_bye') return 'leg_bye';
  if (ball.boundary === 6) return 'six';
  if (ball.boundary === 4) return 'four';
  if (ball.totalRuns === 0 && ball.isLegal) return 'dot';
  if (ball.runsOffBat === 1 && ball.extras === 0 && ball.penaltyRuns === 0) return 'single';
  if (ball.runsOffBat === 2 && ball.extras === 0 && ball.penaltyRuns === 0) return 'two';
  if (ball.runsOffBat === 3 && ball.extras === 0 && ball.penaltyRuns === 0) return 'three';
  if (ball.runsOffBat === 4 && ball.boundary === null && ball.extras === 0 && ball.penaltyRuns === 0) {
    return 'four_non_boundary';
  }
  return 'other';
}

export function buildCommentaryFacts(
  ball: PublicBall,
  teamContext?: CommentaryTeamContext,
): CommentaryFacts {
  const { battingTeam, bowlingTeam } = resolveTeamsForInnings(ball.innings, teamContext);
  const batter = resolvePlayerName(ball.batterId, 'the batter');
  const bowler = resolvePlayerName(ball.bowlerId, 'the bowler');

  return {
    matchId: ball.matchId,
    cycleNumber: ball.cycleNumber,
    seq: ball.seq,
    innings: ball.innings,
    label: ball.label,
    battingTeam,
    bowlingTeam,
    batterName: batter.name,
    bowlerName: bowler.name,
    hasTrustedBatterName: batter.trusted,
    hasTrustedBowlerName: bowler.trusted,
    runsOffBat: ball.runsOffBat,
    penaltyRuns: ball.penaltyRuns,
    runsRun: ball.runsRun,
    boundary: ball.boundary,
    extras: ball.extras,
    extrasType: ball.extrasType,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    isFreeHit: ball.isFreeHit,
    scoreAfterRuns: ball.scoreAfter.runs,
    scoreAfterWickets: ball.scoreAfter.wickets,
    scoreAfterOvers: ball.scoreAfter.overs,
    outcome: classifyDeliveryOutcome(ball),
    tracking: ball.tracking
      ? {
          speedKmh: ball.tracking.speedKmh,
          length: ball.tracking.length,
          shotType: ball.tracking.shotType,
        }
      : null,
  };
}
