import { commentaryChoices } from '../../src/modules/commentary/commentary.validator.js';
import { describe, expect, it } from 'vitest';
import {
  buildCommentaryFacts,
  validateAndRenderCommentary,
  classifyDeliveryOutcome,
  COMMENTARY_MAX_CODE_POINTS,
  renderFallbackCommentary,
} from '../../src/modules/commentary/index.js';
import {
  applyDelivery,
  createInitialMatchState,
  createSeededRng,
  DEMO_MATCH_CONFIG,
  generateDeliveryOutcome,
} from '../../src/modules/cricket/index.js';
import type { PublicBall } from '../../src/modules/simulator/simulator.types.js';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  return {
    id: overrides.id ?? 'ball-1',
    matchId: overrides.matchId ?? 'demo',
    cycleId: overrides.cycleId ?? 'cycle-1',
    cycleNumber: overrides.cycleNumber ?? 1,
    seq: overrides.seq ?? 1,
    innings: overrides.innings ?? 1,
    over: overrides.over ?? 0,
    ball: overrides.ball ?? 1,
    label: overrides.label ?? '0.1',
    batterId: overrides.batterId ?? 'IND-01',
    nonStrikerId: overrides.nonStrikerId ?? 'IND-02',
    bowlerId: overrides.bowlerId ?? 'AUS-08',
    runsOffBat: overrides.runsOffBat ?? 0,
    penaltyRuns: overrides.penaltyRuns ?? 0,
    runsRun: overrides.runsRun ?? 0,
    boundary: overrides.boundary ?? null,
    extras: overrides.extras ?? 0,
    extrasType: overrides.extrasType ?? null,
    totalRuns: overrides.totalRuns ?? 0,
    isLegal: overrides.isLegal ?? true,
    isWicket: overrides.isWicket ?? false,
    wicketType: overrides.wicketType ?? null,
    isFreeHit: overrides.isFreeHit ?? false,
    scoreAfter: overrides.scoreAfter ?? {
      runs: 0,
      wickets: 0,
      legalBalls: 1,
      overs: '0.1',
    },
    tracking: overrides.tracking ?? null,
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: overrides.createdAt ?? '2026-12-23T12:00:00.000Z',
  };
}

describe('Commentary Facts & Deterministic Fallback', () => {
  it('classifies all supported outcomes and renders accurate fallback lines', () => {
    const cases: Array<[Partial<PublicBall>, string, RegExp]> = [
      [{ seq: 1, totalRuns: 0, isLegal: true }, 'dot', /no run/i],
      [{ seq: 2, runsOffBat: 1, totalRuns: 1 }, 'single', /single|one run/i],
      [{ seq: 3, runsOffBat: 2, totalRuns: 2 }, 'two', /two runs/i],
      [{ seq: 4, runsOffBat: 3, totalRuns: 3 }, 'three', /three runs/i],
      [{ seq: 5, runsOffBat: 4, totalRuns: 4, boundary: 4 }, 'four', /FOUR|Four runs/],
      [{ seq: 6, runsOffBat: 6, totalRuns: 6, boundary: 6 }, 'six', /SIX|six/],
      [{ seq: 7, runsOffBat: 4, totalRuns: 4, boundary: null }, 'four_non_boundary', /runs four/i],
      [{ seq: 8, isWicket: true, wicketType: 'bowled' }, 'wicket', /bowled|bowls/i],
      [{ seq: 9, isWicket: true, wicketType: 'lbw' }, 'wicket', /lbw/i],
      [{ seq: 10, isWicket: true, wicketType: 'caught' }, 'wicket', /caught/i],
      [
        { seq: 11, extrasType: 'wide', extras: 1, totalRuns: 1, isLegal: false },
        'wide',
        /Wide.*1 wide/i,
      ],
      [
        { seq: 12, extrasType: 'wide', extras: 3, totalRuns: 3, isLegal: false },
        'wide',
        /3 wides/i,
      ],
      [
        { seq: 13, extrasType: 'no_ball', extras: 1, totalRuns: 1, isLegal: false },
        'no_ball',
        /No-ball.*1 run/i,
      ],
      [
        { seq: 14, extrasType: 'no_ball', extras: 1, runsOffBat: 2, totalRuns: 3, isLegal: false },
        'no_ball',
        /No-ball.*2 runs off the bat/i,
      ],
      [
        {
          seq: 15,
          extrasType: 'no_ball',
          extras: 1,
          runsOffBat: 4,
          boundary: 4,
          totalRuns: 5,
          isLegal: false,
        },
        'no_ball',
        /No-ball and FOUR/i,
      ],
      [{ seq: 16, extrasType: 'bye', extras: 2, totalRuns: 2 }, 'bye', /2 byes/i],
      [{ seq: 17, extrasType: 'leg_bye', extras: 1, totalRuns: 1 }, 'leg_bye', /One leg-bye/i],
      [{ seq: 18, isFreeHit: true, totalRuns: 0 }, 'dot', /Free hit:.*no run/i],
    ];

    for (const [override, expectedOutcome, pattern] of cases) {
      const ball = makeBall(override);
      expect(classifyDeliveryOutcome(ball)).toBe(expectedOutcome);
      const facts = buildCommentaryFacts(ball);
      const line = renderFallbackCommentary(facts);
      expect(line).toMatch(pattern);
      expect(Array.from(line).length).toBeLessThanOrEqual(COMMENTARY_MAX_CODE_POINTS);
    }
  });

  it('resolves teams by innings, handles unknown players safely, and preserves tracking/cycle context', () => {
    const ball1 = makeBall({
      innings: 1,
      batterId: 'IND-01',
      bowlerId: 'AUS-08',
      cycleNumber: 4,
      tracking: {
        shotAngle: 45,
        distance: 62,
        pitchX: 0.1,
        pitchY: 3.2,
        speedKmh: 141.5,
        length: 'full',
        shotType: 'cover_drive',
      },
    });
    const f1 = buildCommentaryFacts(ball1, { teamA: 'India', teamB: 'Australia' });
    expect(f1.battingTeam).toBe('India');
    expect(f1.bowlingTeam).toBe('Australia');
    expect(f1.batterName).toBe('Aarav Kulkarni');
    expect(f1.bowlerName).toBe('Mitchell Harper');
    expect(f1.tracking?.speedKmh).toBe(141.5);
    expect(f1.cycleNumber).toBe(4);

    const ball2 = makeBall({
      innings: 2,
      batterId: 'UNKNOWN-BAT',
      bowlerId: 'UNKNOWN-BOWL',
      tracking: null,
    });
    const f2 = buildCommentaryFacts(ball2, { teamA: 'Titans', teamB: 'Royals' });
    expect(f2.battingTeam).toBe('Royals');
    expect(f2.bowlingTeam).toBe('Titans');
    expect(f2.batterName).toBe('the batter');
    expect(f2.bowlerName).toBe('the bowler');
    expect(f2.hasTrustedBatterName).toBe(false);
    expect(f2.hasTrustedBowlerName).toBe(false);
    expect(f2.tracking).toBeNull();
  });

  it('generates valid deterministic fallback commentary across two full simulated T20 matches', () => {
    const seenOutcomes = new Set<string>();
    let totalBalls = 0;
    let seq = 0;

    for (let cycle = 1; cycle <= 2; cycle += 1) {
      let state = createInitialMatchState(DEMO_MATCH_CONFIG, cycle);
      const rng = createSeededRng(20261221 + cycle);

      while (state.status !== 'completed') {
        const outcome = generateDeliveryOutcome(state, rng);
        const applied = applyDelivery(state, outcome);
        state = applied.state;
        const d = applied.delivery;
        totalBalls += 1;
        seq += 1;

        const publicBall: PublicBall = {
          id: `sim-${cycle}-${seq}`,
          matchId: 'demo',
          cycleId: `cycle-${cycle}`,
          cycleNumber: cycle,
          seq,
          innings: d.innings,
          over: d.over,
          ball: d.ball,
          label: d.label,
          batterId: d.batterId,
          nonStrikerId: d.nonStrikerId,
          bowlerId: d.bowlerId,
          runsOffBat: d.runsOffBat,
          penaltyRuns: d.penaltyRuns,
          runsRun: d.runsRun,
          boundary: d.boundary,
          extras: d.extras,
          extrasType: d.extrasType,
          totalRuns: d.totalRuns,
          isLegal: d.isLegal,
          isWicket: d.isWicket,
          wicketType: d.wicketType,
          isFreeHit: d.isFreeHit,
          scoreAfter: d.scoreAfter,
          tracking: d.tracking,
          commentary: null,
          commentaryStatus: 'pending',
          createdAt: '2026-12-23T12:00:00.000Z',
        };

        const snapshotBefore = JSON.stringify(publicBall);
        const facts = buildCommentaryFacts(publicBall);
        seenOutcomes.add(facts.outcome);
        const text = renderFallbackCommentary(facts);

        const choices = commentaryChoices(facts);
        const lines = [
          ...choices.alternatives,
          ...choices.openings.flatMap((start) => choices.endings.map((end) => start + end)),
        ];
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          const rendered = validateAndRenderCommentary({ seq, style: 'crisp', line }, facts);
          if (!rendered.ok) throw new Error('Valid plan rejected at ' + seq);
          expect(rendered.text.includes('Free hit:')).toBe(d.isFreeHit);
          expect(rendered.text).toContain(facts.batterName);
          expect(rendered.text).toContain(facts.bowlerName);
          if (d.isWicket) expect(rendered.text.toLowerCase()).toContain(d.wicketType);
          if (d.boundary === 4) expect(rendered.text).toMatch(/four/i);
          if (d.boundary === 6) expect(rendered.text).toMatch(/six/i);
          if (d.extrasType)
            expect(rendered.text.toLowerCase()).toContain(d.extrasType.replace('_', '-'));
        }
        expect(text.includes('Free hit:')).toBe(d.isFreeHit);
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toContain('\n');
        expect(Array.from(text).length).toBeLessThanOrEqual(COMMENTARY_MAX_CODE_POINTS);
        expect(JSON.stringify(publicBall)).toBe(snapshotBefore);
      }
    }

    expect(totalBalls).toBeGreaterThan(200);
    expect(seenOutcomes.has('dot')).toBe(true);
    expect(seenOutcomes.has('single')).toBe(true);
    expect(seenOutcomes.has('four')).toBe(true);
    expect(seenOutcomes.has('six')).toBe(true);
    expect(seenOutcomes.has('wicket')).toBe(true);
  });
});
