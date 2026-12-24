import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InningsRecapPanel } from '../src/components/innings-summary/InningsRecapPanel';
import { describe, expect, it } from 'vitest';
import {
  validateInningsSummariesResponse,
  validatePublicInningsSummary,
} from '../src/services/inningsSummary';
import { buildMatchWebSocketUrl, parseWsMessage } from '../src/services/matchSocket';

function makeValidCompletedSummary(innings: 1 | 2 = 1) {
  return {
    innings,
    status: 'ready',
    source: 'gemini',
    battingTeam: innings === 1 ? 'India' : 'Australia',
    bowlingTeam: innings === 1 ? 'Australia' : 'India',
    startSeq: 1,
    endSeq: 120,
    headline: 'India power to 184/6',
    summary: 'India posted 184/6 in 20.0 overs led by a strong batting effort.',
    highlights: [
      {
        id: 'highlight-1',
        type: 'top_scorer',
        category: 'batting',
        title: 'Top scorer',
        description: 'Scored 74 off 46 balls.',
        primaryMetric: { label: 'Runs', value: '74' },
        secondaryMetrics: [{ label: 'SR', value: '160.87' }],
        playerIds: ['ind-1'],
        evidenceRefs: ['player:ind-1'],
      },
      {
        id: 'highlight-2',
        type: 'best_bowling',
        category: 'bowling',
        title: 'Best bowling',
        description: 'Took 3/28 in 4.0 overs.',
        primaryMetric: { label: 'Figures', value: '3/28' },
        secondaryMetrics: [{ label: 'Econ', value: '7.00' }],
        playerIds: ['aus-1'],
        evidenceRefs: ['player:aus-1'],
      },
      {
        id: 'highlight-3',
        type: 'highest_scoring_over',
        category: 'momentum',
        title: 'Over 18 surge',
        description: '22 runs scored in Over 18.',
        primaryMetric: { label: 'Over runs', value: '22' },
        secondaryMetrics: [{ label: 'Over', value: 'Over 18' }],
        playerIds: [],
        overNumber: 18,
        evidenceRefs: ['over:18'],
      },
    ],
    statistics: {
      matchId: 'demo',
      cycleNumber: 2,
      innings,
      battingTeamId: 'india',
      bowlingTeamId: 'australia',
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      startSeq: 1,
      endSeq: 120,
      endReason: 'overs_completed',
      runs: 184,
      wickets: 6,
      legalBalls: 120,
      overs: '20.0',
      runRate: '9.20',
      fours: 18,
      sixes: 7,
      boundaryRuns: 114,
      dotBalls: 36,
      extras: { wides: 4, noBalls: 1, byes: 0, legByes: 2, total: 7 },
      topScorers: [],
      notableBatters: [],
      bestBowlers: [],
      notableBowlers: [],
      highestPartnership: null,
      phases: [
        {
          phase: 'powerplay',
          label: 'Powerplay',
          oversRange: 'Overs 1–6',
          startOver: 1,
          endOver: 6,
          runs: 52,
          wickets: 1,
          legalBalls: 36,
          runRate: '8.67',
          boundaries: 7,
          isPartial: false,
        },
      ],
      target: null,
      runsRequiredBeforeFinalBall: null,
      ballsRemaining: null,
      wicketsRemaining: null,
      result: null,
    },
    momentum: [
      {
        overNumber: 1,
        runs: 8,
        wickets: 0,
        legalBalls: 6,
        cumulativeRuns: 8,
        cumulativeWickets: 0,
        boundaries: 1,
        startSeq: 1,
        endSeq: 6,
        isCompleted: true,
        phase: 'powerplay',
        deliveries: [],
      },
    ],
    generatedAt: '2026-12-23T12:00:00.000Z',
  };
}

describe('inningsSummary validation', () => {
  it('accepts valid ready, fallback, and pending summaries', () => {
    const ready = makeValidCompletedSummary(1);
    expect(validatePublicInningsSummary(ready)?.status).toBe('ready');

    const fallback = { ...ready, status: 'fallback', source: 'deterministic' };
    expect(validatePublicInningsSummary(fallback)?.source).toBe('deterministic');

    const pending = {
      innings: 1,
      status: 'pending',
      source: null,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      startSeq: 1,
      endSeq: 120,
    };
    expect(validatePublicInningsSummary(pending)?.status).toBe('pending');

    const resp = validateInningsSummariesResponse(
      {
        matchId: 'demo',
        cycleNumber: 2,
        latestCompletedCycleNumber: 1,
        asOfSeq: 120,
        summaries: [ready],
      },
      'demo',
    );
    expect(resp?.summaries).toHaveLength(1);
    expect(resp?.latestCompletedCycleNumber).toBe(1);
  });

  it('rejects damaged nested data, repeated highlights and mixed innings', () => {
    const valid = makeValidCompletedSummary();
    for (const patch of [
      { statistics: { ...valid.statistics, extras: null } },
      { statistics: { ...valid.statistics, phases: [null] } },
      { statistics: { ...valid.statistics, innings: 2 } },
      { highlights: Array(3).fill(valid.highlights[0]) },
      { momentum: [{ ...valid.momentum[0], deliveries: [{ marker: {} }] }] },
    ]) expect(validatePublicInningsSummary({ ...valid, ...patch })).toBeNull();
  });

  it('rejects mismatched matchId, wrong highlight count, and mismatched source/status', () => {
    const ready = makeValidCompletedSummary(1);
    expect(
      validatePublicInningsSummary({ ...ready, highlights: ready.highlights.slice(0, 2) }),
    ).toBeNull();
    expect(
      validatePublicInningsSummary({ ...ready, source: 'deterministic' }),
    ).toBeNull();
    expect(
      validatePublicInningsSummary({ ...ready, status: 'fallback', source: 'gemini' }),
    ).toBeNull();
    expect(
      validateInningsSummariesResponse(
        {
          matchId: 'other',
          cycleNumber: 2,
          latestCompletedCycleNumber: null,
          asOfSeq: 120,
          summaries: [ready],
        },
        'demo',
      ),
    ).toBeNull();
  });
});

describe('matchSocket summaries support', () => {
  it('builds WebSocket URL with summaries subscription and parses innings_summary_updated frames', () => {
    const url = buildMatchWebSocketUrl('demo', 10, 'http://localhost:5173', {
      subscribePredictions: true,
      subscribeSummaries: true,
    });
    expect(url).toContain('updates=predictions%2Csummaries');

    const parsed = parseWsMessage(
      JSON.stringify({
        type: 'innings_summary_updated',
        matchId: 'demo',
        cycleNumber: 2,
        innings: 1,
        endSeq: 120,
        status: 'ready',
        source: 'gemini',
        revision: 1,
      }),
    );
    expect(parsed?.type).toBe('innings_summary_updated');
  });
});

it('keeps the saved recap readable and offers recovery after a failed refresh', () => {
  const summary = validatePublicInningsSummary(makeValidCompletedSummary());
  if (!summary) throw new Error('Invalid recap fixture');
  const noop = () => {};
  const html = renderToStaticMarkup(createElement(InningsRecapPanel, {
    recap: {
      currentCycleNumber: 3, selectedCycleNumber: 2, latestCompletedCycleNumber: 2,
      selectedInnings: 1, selectedSummary: summary, currentCycleSummaries: [],
      previousCycleSummaries: [summary], summariesForSelectedCycle: [summary],
      loading: false, error: 'Failed to refresh', notice: null, hasNewRecapIndicator: false,
      selectCycle: noop, selectInnings: noop, openRecapFor: noop, dismissNotice: noop,
      retry: noop, handleWsSummaryUpdated: noop, handleLiveSynchronized: noop,
    },
    scorecard: null, connectionStatus: 'live', onAskQuestion: noop,
    onBackToLive: noop, onViewScorecard: noop,
  }));
  expect(html).toContain('Could not refresh this recap');
  expect(html).toContain('Retry');
  expect(html).toContain('India power to 184/6');
  expect(html).toContain('Return to current match');
  expect(html).not.toContain('View scorecard');
  for (const card of summary.highlights) expect(html).toContain(card.title);
});
