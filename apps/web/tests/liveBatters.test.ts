import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LiveBatters } from '../src/components/matches/LiveBatters';
import type { ScorecardInningsView } from '../src/types/liveMatch';

it('moves the strike marker without swapping the two batter rows', () => {
  const first = { id: 'a', name: 'First Batter' };
  const second = { id: 'b', name: 'Second Batter' };
  for (const [striker, nonStriker] of [[first, second], [second, first]] as const) {
    const innings = {
      striker, nonStriker,
      currentBowler: { id: 'c', name: 'Bowler' },
      battingScorecard: [{ playerId: 'a' }, { playerId: 'b' }],
      bowlingScorecard: [],
      currentPartnership: { runs: 12, balls: 10 },
    } as unknown as ScorecardInningsView;
    const html = renderToStaticMarkup(createElement(LiveBatters, { innings, freeHitPending: false }));
    expect(html).toMatch(/First Batter.*Second Batter/);
    expect(html).toContain(striker.name + ' <span aria-label="On strike"');
  }
});
