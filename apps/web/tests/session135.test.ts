import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { phaseTotals, OverChart, RunChart } from '../src/components/matches/TrendCharts';
import { TrendsPanel } from '../src/components/matches/TrendsPanel';
import { PlayerForm } from '../src/components/players/PlayerVisuals';
import type { PlayerProfileResponse } from '../src/types/players';

const bars = [6, 7, 15, 16, 20].map((n) => ({
  overNumber: n - 1,
  displayOver: n,
  runs: n,
  wickets: 1,
  legalBalls: 6,
  isPartial: false,
}));
it('keeps phase boundaries inclusive and distinguishes no play from a maiden', () => {
  expect(phaseTotals(bars).map((p) => [p.runs, p.wickets])).toEqual([
    [6, 1],
    [22, 2],
    [36, 2],
  ]);
  expect(phaseTotals([{ ...bars[0]!, runs: 0 }]).map((p) => p.played)).toEqual([
    true,
    false,
    false,
  ]);
  expect(renderToStaticMarkup(createElement(OverChart, { bars }))).toContain('Over 20, 20 runs');
});
it('keeps both innings identifiable on unequal legal-ball counts', () => {
  const score = { runs: 0, wickets: 0, legalBalls: 0 };
  const html = renderToStaticMarkup(
    createElement(RunChart, {
      teams: ['India', 'Australia'],
      series: [
        [score, { ...score, legalBalls: 120, runs: 153 }],
        [score, { ...score, legalBalls: 7, runs: 12 }],
      ],
    }),
  );
  expect(html).toContain('IND · 153/0 (20.0)');
  expect(html).toContain('AUS · 12/0 (1.1)');
});
it('names the win estimate region after the real team', () => {
  const html = renderToStaticMarkup(
    createElement(TrendsPanel, {
      overlay: null,
      teamA: 'India',
      teamB: 'Australia',
      currentInningsNumber: 1,
      currentBattingTeam: 'India',
      currentInnings: null,
      completedInnings: [],
      playerNamesById: new Map(),
      visibleSeq: 0,
      result: null,
      matchStatus: 'live',
      history: {
        balls: [],
        firstSeq: null,
        highWaterSeq: 0,
        loaded: true,
        loading: false,
        refreshing: false,
        complete: true,
        error: null,
      },
    }),
  );
  expect(html).toContain('aria-label="India win estimate"');
});
it('shows zero runs separately from did not bat', () => {
  const profile = {
    recentForm: {
      matches: [true, false].map((didBat, i) => ({
        cycleId: String(i),
        cycleNumber: i + 1,
        batting: { didBat, runs: 0 },
      })),
    },
  } as unknown as PlayerProfileResponse;
  const html = renderToStaticMarkup(createElement(PlayerForm, { profile }));
  expect(html).toContain('runs</span>0');
  expect(html).toContain('runs</span>–');
});
