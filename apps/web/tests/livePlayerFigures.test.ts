import { expect, it } from 'vitest';
import { withLiveFigures } from '../src/utils/livePlayerFigures';
import type { PlayerProfileResponse } from '../src/types/players';
import type { ScorecardResponse } from '../src/types/liveMatch';

const profile = {
  player: { id: 'a' },
  match: { cycleId: 1, asOfSeq: 12 },
  thisMatch: { batting: { runs: 4 }, bowling: { didBowl: false } },
} as unknown as PlayerProfileResponse;

function card(latestSeq = 13, cycleId = 1) {
  return {
    match: { latestSeq, cycleId },
    currentInnings: {
      striker: { id: 'a' },
      nonStriker: { id: 'b' },
      currentBowler: { id: 'c' },
      battingScorecard: [{ playerId: 'a', runs: 8, ballsFaced: 2 }],
      bowlingScorecard: [],
    },
    completedInnings: [
      { battingScorecard: [], bowlingScorecard: [{ playerId: 'a', legalBalls: 6, wickets: 1 }] },
    ],
  } as unknown as ScorecardResponse;
}

it('updates the open batter while preserving bowling figures from innings one', () => {
  expect(withLiveFigures(profile, 'a', card())).toMatchObject({
    match: { asOfSeq: 13 },
    thisMatch: {
      isOnStrike: true,
      batting: { runs: 8, didBat: true },
      bowling: { wickets: 1, didBowl: true },
    },
  });
  expect(profile.thisMatch?.batting.runs).toBe(4);
});

it('rejects unrelated profiles and ignores delayed scorecards', () => {
  expect(withLiveFigures(profile, 'b', card())).toBeNull();
  expect(withLiveFigures(profile, 'a', card(14, 2))).toBeNull();
  expect(withLiveFigures(profile, 'a', card(11))).toBe(profile);
});
