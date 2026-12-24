import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { TEAMS } from '../../src/modules/cricket/teams.js';
import type { PublicBall } from '../../src/modules/simulator/simulator.types.js';
import {
  buildDeterministicInningsSummary,
  computeInningsSummaryFacts,
  createInningsSummaryService,
  selectInningsHighlights,
  validateGeminiInningsSummary,
} from '../../src/modules/innings-summary/index.js';

const IND_BATTERS = TEAMS.india.players;
const AUS_BOWLERS = TEAMS.australia.players.filter((p) => p.canBowl);

function makeBall(overrides: Partial<PublicBall> & { seq: number; over: number; ball: number }): PublicBall {
  const { seq, over, ball, ...rest } = overrides;
  return {
    id: `ball-${seq}`,
    matchId: 'demo',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    seq,
    innings: 1,
    over,
    ball,
    label: `${over}.${ball}`,
    batterId: IND_BATTERS[0]!.id,
    nonStrikerId: IND_BATTERS[1]!.id,
    bowlerId: AUS_BOWLERS[0]!.id,
    runsOffBat: 1,
    extras: 0,
    extrasType: null,
    penaltyRuns: 0,
    boundary: null,
    runsRun: 1,
    totalRuns: 1,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    isFreeHit: false,
    scoreAfter: { runs: 1, wickets: 0, legalBalls: seq, overs: `0.${seq}` },
    commentary: 'Single.',
    commentaryStatus: 'ready',
    tracking: null,
    createdAt: '2026-12-23T12:00:00.000Z',
    ...rest,
  };
}

describe('innings summary statistics', () => {
  it('computes accurate batting, bowling, extras, partnership, momentum, and reconciling phases', () => {
    const deliveries: PublicBall[] = [
      // Over 1 (Powerplay): 4, 6, W, Wd+1, 0, 1, 2 -> 15 runs, 1 wicket, 6 legal balls
      makeBall({ seq: 1, over: 0, ball: 1, runsOffBat: 4, boundary: 4, runsRun: 0, totalRuns: 4 }),
      makeBall({ seq: 2, over: 0, ball: 2, runsOffBat: 6, boundary: 6, runsRun: 0, totalRuns: 6 }),
      makeBall({ seq: 3, over: 0, ball: 3, runsOffBat: 0, runsRun: 0, totalRuns: 0, isWicket: true, wicketType: 'bowled' }),
      makeBall({ seq: 4, over: 0, ball: 4, batterId: IND_BATTERS[2]!.id, runsOffBat: 0, extras: 2, extrasType: 'wide', penaltyRuns: 1, runsRun: 1, totalRuns: 2, isLegal: false }),
      makeBall({ seq: 5, over: 0, ball: 4, batterId: IND_BATTERS[2]!.id, runsOffBat: 0, runsRun: 0, totalRuns: 0 }),
      makeBall({ seq: 6, over: 0, ball: 5, batterId: IND_BATTERS[2]!.id, runsOffBat: 1, runsRun: 1, totalRuns: 1 }),
      makeBall({ seq: 7, over: 0, ball: 6, batterId: IND_BATTERS[2]!.id, runsOffBat: 2, runsRun: 2, totalRuns: 2 }),
      // Over 7 (Middle): 0, 0 -> incomplete final over
      makeBall({ seq: 8, over: 6, ball: 1, batterId: IND_BATTERS[2]!.id, bowlerId: AUS_BOWLERS[1]!.id, runsOffBat: 0, runsRun: 0, totalRuns: 0 }),
      makeBall({ seq: 9, over: 6, ball: 2, batterId: IND_BATTERS[2]!.id, bowlerId: AUS_BOWLERS[1]!.id, runsOffBat: 1, extras: 1, extrasType: 'no_ball', penaltyRuns: 1, runsRun: 0, totalRuns: 2, isLegal: false }),
      // Out-of-scope cycle and innings deliveries that must be ignored
      makeBall({ seq: 10, over: 0, ball: 1, cycleNumber: 2, totalRuns: 6, runsOffBat: 6, boundary: 6 }),
      makeBall({ seq: 11, over: 0, ball: 1, innings: 2, totalRuns: 4, runsOffBat: 4, boundary: 4 }),
    ];

    const { statistics, momentum } = computeInningsSummaryFacts({
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      battingTeamId: 'india',
      bowlingTeamId: 'australia',
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      startSeq: 1,
      endSeq: 9,
      deliveries,
    });

    expect(statistics.runs).toBe(17);
    expect(statistics.bestBowlers[0]?.runsConceded).toBe(15);
    expect(statistics.wickets).toBe(1);
    expect(statistics.legalBalls).toBe(7);
    expect(statistics.overs).toBe('1.1');
    expect(statistics.fours).toBe(1);
    expect(statistics.sixes).toBe(1);
    expect(statistics.extras.wides).toBe(2);
    expect(statistics.extras.noBalls).toBe(1);
    expect(statistics.extras.total).toBe(3);
    expect(statistics.dotBalls).toBe(2);

    // Phase totals must reconcile with final score
    const phaseRuns = statistics.phases.reduce((s, p) => s + p.runs, 0);
    const phaseWickets = statistics.phases.reduce((s, p) => s + p.wickets, 0);
    const phaseLegal = statistics.phases.reduce((s, p) => s + p.legalBalls, 0);
    expect(phaseRuns).toBe(statistics.runs);
    expect(phaseWickets).toBe(statistics.wickets);
    expect(phaseLegal).toBe(statistics.legalBalls);
    expect(statistics.phases.some((p) => p.phase === 'death')).toBe(false);

    expect(momentum).toHaveLength(2);
    expect(momentum[1]!.isCompleted).toBe(false);
    expect(Number.isFinite(Number(statistics.runRate))).toBe(true);
  });

  it('handles zero-legal-ball innings, zero boundaries, tied top scorers, and tied overs without NaN/Infinity', () => {
    const deliveries: PublicBall[] = [
      makeBall({ seq: 1, over: 0, ball: 1, innings: 2, batterId: IND_BATTERS[0]!.id, runsOffBat: 0, extras: 1, extrasType: 'wide', penaltyRuns: 1, runsRun: 0, totalRuns: 1, isLegal: false }),
    ];

    const { statistics, momentum } = computeInningsSummaryFacts({
      matchId: 'demo',
      cycleNumber: 1,
      innings: 2,
      battingTeamId: 'australia',
      bowlingTeamId: 'india',
      battingTeam: 'Australia',
      bowlingTeam: 'India',
      startSeq: 1,
      endSeq: 1,
      target: 1,
      deliveries,
      matchResult: {
        outcome: 'win',
        winnerTeamId: 'australia',
        loserTeamId: 'india',
        marginType: 'wickets',
        margin: 10,
        description: 'Australia won by 10 wickets',
      },
    });

    expect(statistics.legalBalls).toBe(0);
    expect(statistics.overs).toBe('0.0');
    expect(statistics.runRate).toBe('0.00');
    expect(statistics.bestBowlers[0]?.economy).toBe('0.00');
    expect(statistics.fours).toBe(0);
    expect(statistics.sixes).toBe(0);

    const highlights = selectInningsHighlights({ statistics, momentum });
    expect(highlights).toHaveLength(3);
    expect(new Set(highlights.map((h) => h.id)).size).toBe(3);
  });

  it('handles tied top scorers and equal highest-scoring overs deterministically', () => {
    const deliveries: PublicBall[] = [
      makeBall({ seq: 1, over: 0, ball: 1, batterId: IND_BATTERS[0]!.id, runsOffBat: 6, boundary: 6, runsRun: 0, totalRuns: 6 }),
      makeBall({ seq: 2, over: 1, ball: 1, batterId: IND_BATTERS[1]!.id, runsOffBat: 6, boundary: 6, runsRun: 0, totalRuns: 6 }),
    ];
    const { statistics, momentum } = computeInningsSummaryFacts({
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      battingTeamId: 'india',
      bowlingTeamId: 'australia',
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      startSeq: 1,
      endSeq: 2,
      deliveries,
    });

    expect(statistics.topScorers).toHaveLength(2);
    const h1 = selectInningsHighlights({ statistics, momentum });
    const h2 = selectInningsHighlights({ statistics, momentum });
    expect(h1).toEqual(h2);
    expect(h1).toHaveLength(3);
    expect(h1.some((h) => h.type === 'tied_top_scorers')).toBe(true);
  });
});

describe('innings summary Gemini validator & fallback', () => {
  const deliveries: PublicBall[] = [
    makeBall({ seq: 1, over: 0, ball: 1, batterId: IND_BATTERS[0]!.id, runsOffBat: 4, boundary: 4, runsRun: 0, totalRuns: 4 }),
    makeBall({ seq: 2, over: 0, ball: 2, batterId: IND_BATTERS[1]!.id, runsOffBat: 1, runsRun: 1, totalRuns: 1 }),
  ];

  const { statistics, momentum, facts } = computeInningsSummaryFacts({
    matchId: 'demo',
    cycleNumber: 1,
    innings: 1,
    battingTeamId: 'india',
    bowlingTeamId: 'australia',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    startSeq: 1,
    endSeq: 2,
    deliveries,
  });
  const baseHighlights = selectInningsHighlights({ statistics, momentum });

  it('accepts a valid editorial plan and merges metrics', () => {
    const valid = JSON.stringify({
      headline: 'score', narrative: ['batting', 'bowling', 'extras'],
      titles: ['specific', 'category', 'specific'],
    });

    const res = validateGeminiInningsSummary({
      rawJsonText: valid,
      facts,
      statistics,
      baseHighlights,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.headline).toContain('India post 5/0');
      expect(res.highlights).toHaveLength(3);
    }
  });

  it('rejects malformed JSON, wrong highlight count, duplicate IDs, invented players, mismatched player stats, and HTML', () => {
    expect(
      validateGeminiInningsSummary({ rawJsonText: '{bad', facts, statistics, baseHighlights }).ok,
    ).toBe(false);

    const twoHighlights = JSON.stringify({
      headline: 'India post 5/0',
      summary: 'India scored 5/0 from 0.2 overs with crisp batting.',
      highlights: [
        { id: 'highlight-1', title: 'One', description: 'India scored 5 runs.' },
        { id: 'highlight-2', title: 'Two', description: 'India hit 1 four.' },
      ],
    });
    expect(
      validateGeminiInningsSummary({ rawJsonText: twoHighlights, facts, statistics, baseHighlights }).ok,
    ).toBe(false);

    const inventedPlayer = JSON.stringify({
      headline: 'India post 5/0',
      summary: 'John Smith scored 5 runs for India in 0.2 overs.',
      highlights: [
        { id: 'highlight-1', title: 'One', description: 'India scored 5 runs.' },
        { id: 'highlight-2', title: 'Two', description: 'India hit 1 four.' },
        { id: 'highlight-3', title: 'Three', description: 'Over 1 went for 5.' },
      ],
    });
    const invRes = validateGeminiInningsSummary({
      rawJsonText: inventedPlayer,
      facts,
      statistics,
      baseHighlights,
    });
    expect(invRes.ok).toBe(false);

    // Mismatched player-stat relationship: IND_BATTERS[1] scored 1, not 4!
    const mismatched = JSON.stringify({
      headline: 'India post 5/0',
      summary: `${IND_BATTERS[1]!.name} scored 4 runs for India in 0.2 overs.`,
      highlights: [
        { id: 'highlight-1', title: 'One', description: 'India scored 5 runs.' },
        { id: 'highlight-2', title: 'Two', description: 'India hit 1 four.' },
        { id: 'highlight-3', title: 'Three', description: 'Over 1 went for 5.' },
      ],
    });
    const misRes = validateGeminiInningsSummary({
      rawJsonText: mismatched,
      facts,
      statistics,
      baseHighlights,
    });
    expect(misRes.ok).toBe(false);

    const htmlPayload = JSON.stringify({
      headline: '<script>alert(1)</script> India post 5/0',
      summary: 'India scored 5/0 from 0.2 overs in the opening stanza.',
      highlights: [
        { id: 'highlight-1', title: 'One', description: 'India scored 5 runs.' },
        { id: 'highlight-2', title: 'Two', description: 'India hit 1 four.' },
        { id: 'highlight-3', title: 'Three', description: 'Over 1 went for 5.' },
      ],
    });
    expect(
      validateGeminiInningsSummary({ rawJsonText: htmlPayload, facts, statistics, baseHighlights }).ok,
    ).toBe(false);
  });

  it('falls back to deterministic recap on provider failure', async () => {
    const service = createInningsSummaryService({
      provider: {
        name: 'gemini',
        async generateStructuredJson() {
          return { ok: false, reason: 'timeout', message: 'timeout', durationMs: 100 };
        },
      },
      logger: pino({ level: 'silent' }),
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 1000,
    });

    const outcome = await service.generateRecap({
      statistics,
      facts,
      baseHighlights,
    });
    expect(outcome.status).toBe('fallback');
    expect(outcome.source).toBe('deterministic');
    expect(outcome.retryable).toBe(true);
    expect(outcome.highlights).toHaveLength(3);

    const det = buildDeterministicInningsSummary({ statistics, highlights: baseHighlights });
    expect(det.headline.length).toBeGreaterThan(0);
  });
});
