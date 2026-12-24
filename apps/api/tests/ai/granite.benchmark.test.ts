import { describe, expect, it } from 'vitest';
import {
  buildBenchmarkPrompt,
  BENCHMARK_EVENT_CATEGORIES,
  estimateNeurons,
  estimateUnknownUsageNeurons,
  generateSyntheticBenchmarkDeliveries,
  getBenchmarkEventCategory,
  projectBatchLatency,
  projectBatchNeurons,
  selectBenchmarkFixtures,
  validateCommentaryBatch,
  type BenchmarkDelivery,
} from '../../src/modules/ai/granite.benchmark.js';

function delivery(overrides: Partial<BenchmarkDelivery> = {}): BenchmarkDelivery {
  return {
    id: 'S1',
    seq: 1,
    cycleNumber: 1,
    innings: 1,
    over: 0,
    ball: 1,
    batterId: 'IND-01',
    batterName: 'Ari',
    bowlerId: 'AUS-08',
    bowlerName: 'Finn-Ryan',
    runsOffBat: 1,
    completedRuns: 1,
    penaltyRuns: 0,
    extras: 0,
    extrasType: null,
    totalRuns: 1,
    isLegal: true,
    boundary: null,
    isWicket: false,
    wicketType: null,
    isFreeHit: false,
    tracking: {
      shotAngle: 40,
      distance: 19,
      pitchX: 0.1,
      pitchY: 3,
      speedKmh: 140,
      length: 'full',
      shotType: 'cover_drive',
    },
    inningsEnded: false,
    matchEnded: false,
    ...overrides,
  };
}

describe('Granite benchmark prompts and factual validation', () => {
  it('generates reproducible valid simulator deliveries with synthetic player identities', () => {
    const first = generateSyntheticBenchmarkDeliveries(1_000, 20_261_224);
    const second = generateSyntheticBenchmarkDeliveries(1_000, 20_261_224);

    expect(first).toHaveLength(1_000);
    expect(first).toEqual(second);
    expect(new Set(first.map((item) => item.seq)).size).toBe(1_000);
    expect(first.some((item) => item.extrasType === 'wide')).toBe(true);
    expect(first.some((item) => item.isWicket)).toBe(true);
    expect(first.every((item) => !item.batterName.includes('Kulkarni'))).toBe(true);
    expect(first.some((item) => item.batterName.includes('-'))).toBe(true);
  });

  it('sends only delivery-level facts and reproducibly maps entities', () => {
    const row = delivery();
    const prompts = ['natural', 'compact', 'json', 'entity'] as const;
    for (const strategy of prompts) {
      const first = buildBenchmarkPrompt(strategy, [row]);
      const second = buildBenchmarkPrompt(strategy, [row]);
      expect(first.prompt).toBe(second.prompt);
      expect(first.prompt).toContain(row.id);
      expect(first.prompt).not.toContain('Wankhede');
      expect(first.prompt).not.toContain('previous commentary');
      expect(first.prompt).not.toContain('private');
      expect(first.prompt).not.toContain('chat');
    }

    const entityPrompt = buildBenchmarkPrompt('entity', [row]);
    expect(entityPrompt.entityNames.get('P1')).toEqual({ name: 'Ari', role: 'batter' });
    expect(entityPrompt.entityNames.get('Q1')).toEqual({ name: 'Finn-Ryan', role: 'bowler' });
    expect(entityPrompt.prompt).toContain('P1');
  });

  it('uses compact batch-local IDs and maps reversed responses back to server-owned deliveries', () => {
    const rows = [
      delivery({ id: 'S42', seq: 42, runsOffBat: 0, completedRuns: 0, totalRuns: 0 }),
      delivery({
        id: 'S43',
        seq: 43,
        batterName: 'Avery Thornfield-Smythe',
        bowlerName: "Jules O'Brien",
        runsOffBat: 1,
        completedRuns: 1,
        totalRuns: 1,
      }),
    ];
    const prompt = buildBenchmarkPrompt('compact-local', rows);
    expect(prompt.prompt).toContain('1: runs=0');
    expect(prompt.prompt).toContain('2: runs=1');
    expect(prompt.prompt).not.toContain('S42');
    expect(prompt.prompt).not.toContain('TRACK=');
    expect(prompt.responseIdMap.get('1')).toBe('S42');
    expect(prompt.deliveryMapping[1]).toMatchObject({
      modelId: '2',
      deliveryId: 'S43',
      matchId: 'granite-benchmark-synthetic',
      sequence: 43,
      batterId: 'IND-01',
      bowlerId: 'AUS-08',
    });

    const result = validateCommentaryBatch('2|A single.\n1|No run.', rows, prompt.entityNames, {
      responseIdMap: prompt.responseIdMap,
      includesTrackingFacts: prompt.includesTrackingFacts,
    });
    expect(result).toMatchObject({ parsedCount: 2, acceptedCount: 2, expectedCount: 2 });
    expect(prompt.prompt.length).toBeLessThan(buildBenchmarkPrompt('compact', rows).prompt.length);
  });

  it('reproduces historical S6, numeric-ID, and foreign-entity failures offline', () => {
    const rows = [
      delivery({ id: 'S2', seq: 2, batterName: 'Ari', bowlerName: 'Theo' }),
      delivery({ id: 'S4', seq: 4, batterName: 'Mira Chen', bowlerName: 'Nina Foster' }),
      ...Array.from({ length: 4 }, (_value, index) =>
        delivery({
          id: `S${index + 10}`,
          seq: index + 10,
          batterName: `Batter ${index + 3}`,
          bowlerName: `Bowler ${index + 3}`,
        }),
      ),
    ];

    const wrongDeliveryId = validateCommentaryBatch('S6|No run.\nS6|A single.', rows.slice(0, 2));
    expect(wrongDeliveryId.acceptedCount).toBe(0);
    expect(wrongDeliveryId.errors).toContain('unknown_delivery_id');
    expect(wrongDeliveryId.lines.map((line) => line.reasons)).toEqual([
      ['missing_delivery_line'],
      ['missing_delivery_line'],
    ]);

    const numericIds = validateCommentaryBatch(
      '{"lines":[{"id":"1","text":"No run."},{"id":"2","text":"A single."}]}',
      rows.slice(0, 2),
    );
    expect(numericIds.acceptedCount).toBe(0);
    expect(numericIds.errors).toContain('unknown_delivery_id');

    const entityPrompt = buildBenchmarkPrompt('entity', rows);
    const foreignEntities = validateCommentaryBatch(
      'S2|A single for P3.\nS4|A single from Q3.',
      rows,
      entityPrompt.entityNames,
    );
    expect(foreignEntities.acceptedCount).toBe(0);
    expect(foreignEntities.lines[0]?.reasons).toContain('cross_delivery_entity');
    expect(foreignEntities.lines[1]?.reasons).toContain('cross_delivery_entity');
  });

  it('builds a minimal structured candidate with only batch-local IDs and visible facts', () => {
    const prompt = buildBenchmarkPrompt('json-local', [
      delivery({
        id: 'S7',
        seq: 7,
        batterName: 'Noah-James Reed',
        extrasType: 'no_ball',
        extras: 1,
        runsOffBat: 1,
        completedRuns: 1,
        totalRuns: 2,
        isLegal: false,
        tracking: null,
      }),
    ]);
    expect(prompt.prompt).toContain('1: runs=2 extra=no_ball bat=1');
    expect(prompt.prompt).not.toContain('S7');
    expect(prompt.prompt).not.toContain('TRACK=');
    expect(prompt.responseFormat).toMatchObject({
      type: 'json_schema',
      json_schema: {
        properties: {
          lines: {
            items: {
              properties: {
                id: { enum: ['1'] },
              },
            },
          },
        },
      },
    });
    const validation = validateCommentaryBatch(
      '{"lines":[{"id":"1","text":"One run off the bat on a no-ball."}]}',
      [
        delivery({
          id: 'S7',
          seq: 7,
          batterName: 'Noah-James Reed',
          extrasType: 'no_ball',
          extras: 1,
          runsOffBat: 1,
          completedRuns: 1,
          totalRuns: 2,
          isLegal: false,
          tracking: null,
        }),
      ],
      prompt.entityNames,
      {
        responseIdMap: prompt.responseIdMap,
        includesTrackingFacts: prompt.includesTrackingFacts,
      },
    );
    expect(validation.acceptedCount).toBe(1);
  });

  it('selects disjoint paired training and held-out examples across every requested event category', () => {
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, 20_261_224);
    const selected = selectBenchmarkFixtures(deliveries);
    expect(selected.comparison).toHaveLength(BENCHMARK_EVENT_CATEGORIES.length);
    expect(selected.heldOut).toHaveLength(BENCHMARK_EVENT_CATEGORIES.length);
    expect(selected.comparison.map(getBenchmarkEventCategory)).toEqual(BENCHMARK_EVENT_CATEGORIES);
    expect(selected.heldOut.map(getBenchmarkEventCategory)).toEqual(BENCHMARK_EVENT_CATEGORIES);
    expect(
      selected.comparison.some((row) =>
        selected.heldOut.some((testRow) => row.seq === testRow.seq),
      ),
    ).toBe(false);
  });

  it('accepts a supported single and rejects ungrounded shots, names, and outcomes', () => {
    const row = delivery();
    expect(validateCommentaryBatch('S1|A single for Ari.', [row]).acceptedCount).toBe(1);
    expect(
      validateCommentaryBatch('S1|A single for Ari, advancing down the pitch.', [row]).lines[0]
        ?.reasons,
    ).toContain('unsupported_delivery_action');
    expect(
      validateCommentaryBatch('S1|A cover drive for Ari.', [
        delivery({ tracking: { ...row.tracking!, shotType: 'defensive' } }),
      ]).lines[0]?.reasons,
    ).toContain('unsupported_shot_detail');
    expect(
      validateCommentaryBatch('S1|A single for Mira Chen.', [row]).lines[0]?.reasons,
    ).toContain('wrong_player_identity');
    expect(validateCommentaryBatch('S1|A six for Ari!', [row]).lines[0]?.reasons).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/incorrect_(?:boundary|batter_runs|delivery_runs)/),
      ]),
    );
  });

  it('validates extras, boundaries, and dismissal type against the exact delivery', () => {
    const wide = delivery({
      extrasType: 'wide',
      extras: 1,
      totalRuns: 1,
      runsOffBat: 0,
      completedRuns: 0,
      isLegal: false,
      tracking: null,
    });
    expect(validateCommentaryBatch('S1|A wide from Finn-Ryan.', [wide]).acceptedCount).toBe(1);
    expect(
      validateCommentaryBatch('S1|A no-ball from Finn-Ryan.', [wide]).lines[0]?.reasons,
    ).toContain('incorrect_extras_type');

    const wicket = delivery({
      runsOffBat: 0,
      completedRuns: 0,
      totalRuns: 0,
      isWicket: true,
      wicketType: 'caught',
      tracking: null,
    });
    expect(validateCommentaryBatch('S1|Caught! Ari is out.', [wicket]).acceptedCount).toBe(1);
    expect(validateCommentaryBatch('S1|Bowled! Ari is out.', [wicket]).lines[0]?.reasons).toContain(
      'incorrect_dismissal_type',
    );

    const boundary = delivery({ runsOffBat: 4, completedRuns: 0, totalRuns: 4, boundary: 4 });
    expect(validateCommentaryBatch('S1|Four runs for Ari!', [boundary]).acceptedCount).toBe(1);
    expect(validateCommentaryBatch('S1|Six for Ari!', [boundary]).lines[0]?.reasons).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/incorrect_(?:boundary|batter_runs|delivery_runs)/),
      ]),
    );
  });

  it('accepts supported event wording without inventing boundaries or attributing extras to the batter', () => {
    const cases: Array<{ row: BenchmarkDelivery; line: string }> = [
      {
        row: delivery({ runsOffBat: 0, completedRuns: 0, totalRuns: 0, tracking: null }),
        line: 'No run.',
      },
      {
        row: delivery({ runsOffBat: 1, completedRuns: 1, totalRuns: 1 }),
        line: 'A single for Ari.',
      },
      {
        row: delivery({ runsOffBat: 2, completedRuns: 2, totalRuns: 2 }),
        line: 'Two runs.',
      },
      {
        row: delivery({ runsOffBat: 3, completedRuns: 3, totalRuns: 3 }),
        line: 'Three runs.',
      },
      {
        row: delivery({ runsOffBat: 0, completedRuns: 4, totalRuns: 4, tracking: null }),
        line: 'Four runs, all run.',
      },
      {
        row: delivery({ runsOffBat: 4, completedRuns: 0, totalRuns: 4, boundary: 4 }),
        line: 'FOUR!',
      },
      {
        row: delivery({ runsOffBat: 6, completedRuns: 0, totalRuns: 6, boundary: 6 }),
        line: 'SIX!',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 3,
          extras: 1,
          extrasType: 'wide',
          totalRuns: 4,
          isLegal: false,
          tracking: null,
        }),
        line: 'Four wides from that ball.',
      },
      {
        row: delivery({
          runsOffBat: 1,
          completedRuns: 1,
          extras: 1,
          extrasType: 'no_ball',
          totalRuns: 2,
          isLegal: false,
          tracking: null,
        }),
        line: 'One run off the bat on a no-ball.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          extras: 1,
          extrasType: 'bye',
          totalRuns: 1,
          isLegal: false,
          tracking: null,
        }),
        line: 'One bye.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          extras: 1,
          extrasType: 'leg_bye',
          totalRuns: 1,
          isLegal: false,
          tracking: null,
        }),
        line: 'One leg-bye.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          totalRuns: 0,
          isFreeHit: true,
          tracking: null,
        }),
        line: 'Free hit, no run off the bat.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          totalRuns: 0,
          isWicket: true,
          wicketType: 'caught',
          tracking: null,
        }),
        line: 'Caught, Ari is out.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          totalRuns: 0,
          isWicket: true,
          wicketType: 'bowled',
          tracking: null,
        }),
        line: 'Bowled, Ari is out.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          totalRuns: 0,
          isWicket: true,
          wicketType: 'lbw',
          tracking: null,
        }),
        line: 'Out lbw, Ari is gone.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          totalRuns: 0,
          inningsEnded: true,
          tracking: null,
        }),
        line: 'End of the innings.',
      },
      {
        row: delivery({
          runsOffBat: 0,
          completedRuns: 0,
          totalRuns: 0,
          matchEnded: true,
          tracking: null,
        }),
        line: 'Match is over.',
      },
    ];

    for (const { row, line } of cases) {
      expect(
        validateCommentaryBatch(`S1|${line}`, [row], new Map(), {
          includesTrackingFacts: false,
        }).lines[0],
        `${getBenchmarkEventCategory(row)} should accept ${line}`,
      ).toMatchObject({ accepted: true, reasons: [] });
    }

    const longName = delivery({
      batterName: 'Avery Thornfield-Smythe',
      runsOffBat: 1,
      completedRuns: 1,
      totalRuns: 1,
      tracking: null,
    });
    expect(
      validateCommentaryBatch('S1|A single for Avery Thornfield-Smythe!', [longName], new Map(), {
        includesTrackingFacts: false,
      }).acceptedCount,
    ).toBe(1);
  });

  it('rejects unsupported action, direction, false transition, and wrong extras facts', () => {
    const dot = delivery({ runsOffBat: 0, completedRuns: 0, totalRuns: 0, tracking: null });
    expect(
      validateCommentaryBatch('S1|Ari misses the ball.', [dot], new Map(), {
        includesTrackingFacts: false,
      }).lines[0]?.reasons,
    ).toContain('unsupported_delivery_action');
    expect(
      validateCommentaryBatch('S1|Ari drives it to the left.', [dot], new Map(), {
        includesTrackingFacts: false,
      }).lines[0]?.reasons,
    ).toContain('unsupported_shot_detail');
    expect(
      validateCommentaryBatch('S1|Match is over.', [dot], new Map(), {
        includesTrackingFacts: false,
      }).lines[0]?.reasons,
    ).toContain('unsupported_match_transition');

    const fourWide = delivery({
      runsOffBat: 0,
      completedRuns: 3,
      extras: 1,
      extrasType: 'wide',
      totalRuns: 4,
      isLegal: false,
      tracking: null,
    });
    expect(
      validateCommentaryBatch('S1|Four wides from that ball.', [fourWide], new Map(), {
        includesTrackingFacts: false,
      }).lines[0]?.reasons,
    ).not.toContain('incorrect_boundary');
    expect(
      validateCommentaryBatch('S1|Four runs for Ari.', [fourWide], new Map(), {
        includesTrackingFacts: false,
      }).lines[0]?.reasons,
    ).toContain('incorrect_run_attribution');
  });

  it('keeps independently valid partial-batch lines but rejects missing and duplicate IDs', () => {
    const rows = [delivery(), delivery({ id: 'S2', seq: 2, batterName: 'Mira Chen' })];
    const partial = validateCommentaryBatch('S1|A single for Ari.', rows);
    expect(partial.acceptedCount).toBe(1);
    expect(partial.lines[1]?.reasons).toContain('missing_delivery_line');

    const duplicate = validateCommentaryBatch(
      'S1|A single for Ari.\nS1|A single for Ari.\nS2|A single for Mira Chen.',
      rows,
    );
    expect(duplicate.acceptedCount).toBe(1);
    expect(duplicate.lines[0]?.reasons).toContain('duplicate_delivery_id');

    const unknown = validateCommentaryBatch('S1|A single for Ari.\nS99|A single for someone.', [
      rows[0]!,
    ]);
    expect(unknown.acceptedCount).toBe(1);
    expect(unknown.errors).toContain('unknown_delivery_id');
  });

  it('rejects cross-delivery entity substitutions and truncated or unsafe output', () => {
    const rows = [
      delivery(),
      delivery({ id: 'S2', seq: 2, batterName: 'Mira Chen', runsOffBat: 0, totalRuns: 0 }),
    ];
    const names = new Map([
      ['P1', { name: 'Ari', role: 'batter' as const }],
      ['Q1', { name: 'Finn-Ryan', role: 'bowler' as const }],
      ['P2', { name: 'Mira Chen', role: 'batter' as const }],
      ['Q2', { name: 'Finn-Ryan', role: 'bowler' as const }],
    ]);
    const crossed = validateCommentaryBatch('S1|A single for P2.\nS2|No run for P2.', rows, names);
    expect(crossed.lines[0]?.reasons).toContain('cross_delivery_entity');

    expect(
      validateCommentaryBatch('S1|<b>A single for Ari</b>', [rows[0]!]).lines[0]?.reasons,
    ).toContain('unsupported_markup');
    expect(
      validateCommentaryBatch('S1|analysis: a single for Ari', [rows[0]!]).lines[0]?.reasons,
    ).toContain('non_commentary_or_reasoning');
    expect(validateCommentaryBatch('S1|A single for Ari.', [rows[0]!]).acceptedCount).toBe(1);
    expect(
      validateCommentaryBatch(
        'S1|A single for P1.',
        [rows[0]!],
        new Map([['P1', { name: 'Ari', role: 'batter' as const }]]),
      ).lines[0],
    ).toMatchObject({ accepted: true, text: 'A single for Ari.' });
  });

  it('parses the JSON response contract and rejects malformed output', () => {
    const rows = [delivery()];
    expect(
      validateCommentaryBatch('{"lines":[{"id":"S1","text":"A single for Ari."}]}', rows)
        .acceptedCount,
    ).toBe(1);
    expect(validateCommentaryBatch('not a response', rows).lines[0]?.accepted).toBe(false);
    expect(
      validateCommentaryBatch('{"lines":[{"id":"S1","text":"A single"}', rows).errors,
    ).toContain('malformed_json');
  });
});

describe('Granite benchmark neuron and latency estimates', () => {
  it('uses the documented input and output neuron rates', () => {
    expect(estimateNeurons(1_000_000, 1_000_000)).toBe(11_700);
    expect(estimateNeurons(63, 22)).toBeCloseTo(0.320622, 6);
  });

  it('accounts for partial batches and bounded retry overhead', () => {
    const projection = projectBatchNeurons({
      deliveryCount: 5,
      batchSize: 2,
      fullBatchPromptTokens: 40,
      promptTokensPerDelivery: 10,
      completionTokensPerDelivery: 5,
      retryOverhead: 0.2,
    });
    expect(projection).toMatchObject({
      fullBatches: 2,
      partialBatchSize: 1,
      baseRequests: 3,
      retryRequests: 1,
      totalRequests: 4,
      promptTokens: 120,
      completionTokens: 34,
    });
    expect(projection.estimatedNeurons).toBeCloseTo(0.530412, 6);
  });

  it('charges unknown usage conservatively and models timeout-limited batch sizes', () => {
    expect(estimateUnknownUsageNeurons(100, 32)).toBeGreaterThan(estimateNeurons(34, 32));
    const projection = projectBatchLatency({
      batchSize: 4,
      batchWaitMs: 2_800,
      inferenceP50Ms: 500,
      inferenceP95Ms: 1_200,
    });
    expect(projection).toMatchObject({
      configuredBatchSize: 4,
      effectiveBatchSize: 2,
      requestsPerDay: 17_280,
      earliestBallWaitMs: 2_500,
      averageQueueDelayMs: 1_250,
      averageCommentaryDelayMs: 1_750,
      p95CommentaryDelayMs: 3_700,
    });
  });
});

describe('Granite real response regression cases', () => {
  const pair = [
    delivery({ id: 'S2', runsOffBat: 0, totalRuns: 0, completedRuns: 0 }),
    delivery({ id: 'S4' }),
  ];
  const opts = {
    responseIdMap: new Map([
      ['1', 'S2'],
      ['2', 'S4'],
    ]),
    includesTrackingFacts: false,
  };

  it('reads explicit numbered lines, ignores the heading and rejects invented actions and echoed facts', () => {
    expect(
      validateCommentaryBatch(
        'ID|Phrase\n1: No runs scored\n2: Single run scored',
        pair,
        new Map(),
        opts,
      ),
    ).toMatchObject({ parsedCount: 2, acceptedCount: 2 });
    for (const line of [
      'Noah misses, no run.',
      'Ari advances, no run.',
      'Ari|Finn|bat=0|total=0',
      'Single',
      'No run, 99 km/h',
      'Nice ball',
    ]) {
      expect(validateCommentaryBatch('1|' + line, pair, new Map(), opts).acceptedCount).toBe(0);
    }
    expect(validateCommentaryBatch('S2|No run.', pair, new Map(), opts).acceptedCount).toBe(0);
  });

  it('preserves numbered siblings and rejects ambiguous wicket counts or shifted extras', () => {
    const lbw = delivery({
      id: 'S4',
      runsOffBat: 0,
      totalRuns: 0,
      isWicket: true,
      wicketType: 'lbw',
    });
    const score = (response: string) =>
      validateCommentaryBatch(response, [pair[0]!, lbw], new Map(), opts);
    expect(score('1:0 runs\n2:0 LBW wicket').lines[1]?.reasons).toContain('ambiguous_wicket_count');
    expect(score('ID|Ball 1: No runs\nID|Ball 2: 0 runs, LBW').acceptedCount).toBe(2);
    expect(score('1|Dismissed, no runs\n2|LBW').acceptedCount).toBe(1);
    expect(score('1|1 run, wide\n2|0 C').acceptedCount).toBe(0);
  });

  it('keeps explicit four and six boundary amounts separate', () => {
    const rows = [
      delivery({ id: 'S2', boundary: 4, totalRuns: 4, runsOffBat: 4 }),
      delivery({ id: 'S4', boundary: 6, totalRuns: 6, runsOffBat: 6 }),
    ];
    expect(
      validateCommentaryBatch(
        'ID|1: 4 runs, boundary 4\nID|2: 6 runs, boundary 6',
        rows,
        new Map(),
        opts,
      ).acceptedCount,
    ).toBe(2);
    expect(
      validateCommentaryBatch('1|4 runs, boundary 6\n2|6 runs, boundary 4', rows, new Map(), opts)
        .acceptedCount,
    ).toBe(0);
  });
});
