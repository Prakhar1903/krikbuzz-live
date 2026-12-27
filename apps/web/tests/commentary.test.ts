import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CurrentOverStrip } from '../src/components/matches/CurrentOverStrip';
import { MatchNavigation } from '../src/components/matches/MatchNavigation';
import { describe, expect, it } from 'vitest';
import { CommentaryFeed, matchesCommentaryFilter } from '../src/components/matches/CommentaryFeed';
import { buildMatchWebSocketUrl, parseWsMessage, validateCommentaryPage } from '../src/services/matchSocket';
import type { PublicBall, ScorecardResponse, WsCommentaryUpdatedFrame } from '../src/types/liveMatch';
import { buildCompletedOverSummaryMap, formatFactualCommentary } from '../src/utils/deliveryFormat';
import {
  initialLiveMatchState,
  liveMatchReducer,
  MAX_FEED_DELIVERIES,
} from '../src/utils/liveMatchReducer';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  const seq = overrides.seq ?? 1;
  const over = overrides.over ?? Math.floor((seq - 1) / 6);
  const ball = overrides.ball ?? ((seq - 1) % 6) + 1;
  return {
    id: overrides.id ?? `ball-${seq}`,
    matchId: overrides.matchId ?? 'demo',
    cycleId: overrides.cycleId ?? 'cycle-1',
    cycleNumber: overrides.cycleNumber ?? 1,
    seq,
    innings: overrides.innings ?? 1,
    over,
    ball,
    label: overrides.label ?? `${over}.${ball}`,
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
      runs: seq,
      wickets: 0,
      legalBalls: seq,
      overs: `${Math.floor(seq / 6)}.${seq % 6}`,
    },
    tracking: overrides.tracking ?? null,
    commentary: overrides.commentary ?? null,
    commentaryStatus: overrides.commentaryStatus ?? 'pending',
    commentarySource: overrides.commentarySource ?? null,
    createdAt: overrides.createdAt ?? '2026-12-23T12:00:00.000Z',
  };
}

function makeScorecard(latestSeq: number, recentDeliveries: PublicBall[], cycleNumber = 1): ScorecardResponse {
  return {
    match: {
      id: 'demo',
      teamA: 'India',
      teamB: 'Australia',
      format: 'T20',
      venue: 'Wankhede Stadium',
      status: 'live',
      latestSeq,
      cycleId: `cycle-${cycleNumber}`,
      cycleNumber,
      lastUpdatedAt: '2026-12-23T12:00:00.000Z',
    },
    currentInnings: null,
    completedInnings: [],
    result: null,
    recentDeliveries,
  };
}

describe('Commentary WebSocket Parsing & URL Builder', () => {
  it('validates commentary_updated and commentary_reset frames strictly', () => {
    const validUpdate = parseWsMessage(
      JSON.stringify({
        type: 'commentary_updated',
        matchId: 'demo',
        cycleNumber: 2,
        commentarySeq: 15,
        ballSeq: 101,
        commentary: 'FOUR! Aarav Kulkarni finds the boundary off Mitchell Harper.',
        commentaryStatus: 'ready',
        source: 'ai',
      }),
    );
    expect(validUpdate).toMatchObject({
      type: 'commentary_updated',
      commentarySeq: 15,
      ballSeq: 101,
      source: 'ai',
    });

    const validFallback = parseWsMessage(
      JSON.stringify({
        type: 'commentary_updated',
        matchId: 'demo',
        cycleNumber: 2,
        commentarySeq: 16,
        ballSeq: 102,
        commentary: 'Mitchell Harper to Aarav Kulkarni, no run.',
        commentaryStatus: 'failed',
        source: 'fallback',
      }),
    );
    expect(validFallback).toMatchObject({
      type: 'commentary_updated',
      commentaryStatus: 'failed',
      source: 'fallback',
    });

    const validReset = parseWsMessage(
      JSON.stringify({
        type: 'commentary_reset',
        matchId: 'demo',
        reason: 'CURSOR_AHEAD',
        latestCommentarySeq: 47,
      }),
    );
    expect(validReset).toEqual({
      type: 'commentary_reset',
      matchId: 'demo',
      reason: 'CURSOR_AHEAD',
      latestCommentarySeq: 47,
    });

    // Reject invalid/inconsistent frames
    expect(
      parseWsMessage(
        JSON.stringify({
          type: 'commentary_updated',
          matchId: 'demo',
          cycleNumber: 1,
          commentarySeq: 0,
          ballSeq: 1,
          commentary: 'No run.',
          commentaryStatus: 'ready',
          source: 'ai',
        }),
      ),
    ).toBeNull();
    expect(
      parseWsMessage(
        JSON.stringify({
          type: 'commentary_updated',
          matchId: 'demo',
          cycleNumber: 1,
          commentarySeq: 1,
          ballSeq: 1,
          commentary: '   ',
          commentaryStatus: 'ready',
          source: 'ai',
        }),
      ),
    ).toBeNull();
    expect(
      parseWsMessage(
        JSON.stringify({
          type: 'commentary_updated',
          matchId: 'demo',
          cycleNumber: 1,
          commentarySeq: 1,
          ballSeq: 1,
          commentary: 'Mismatched source',
          commentaryStatus: 'ready',
          source: 'fallback',
        }),
      ),
    ).toBeNull();
    expect(
      parseWsMessage(
        JSON.stringify({
          type: 'commentary_updated',
          matchId: 'demo',
          cycleNumber: 1,
          commentarySeq: 1,
          ballSeq: 1,
          commentary: 'Mismatched failed source',
          commentaryStatus: 'failed',
          source: 'ai',
        }),
      ),
    ).toBeNull();
  });

  it('builds combined and ball-only WebSocket URLs correctly', () => {
    const ballOnly = buildMatchWebSocketUrl('demo', 10, 'http://localhost:5173');
    expect(ballOnly).toBe('ws://localhost:5173/ws?matchId=demo&since=10');

    const combined = buildMatchWebSocketUrl('demo', 10, 'http://localhost:5173', {
      subscribePredictions: true,
      subscribeChat: true,
      subscribeCommentary: true,
      chatSince: 5,
      commentarySince: 0,
    });
    expect(combined).toContain('updates=predictions%2Cchat%2Ccommentary');
    expect(combined).toContain('chatSince=5');
    expect(combined).toContain('commentarySince=0');
  });
});

describe('Commentary State, Snapshot Race Protection & Recovery', () => {
  it('updates matching pending ball without changing order, score, ball cursor, or lastAnimatedSeq', () => {
    const b101 = makeBall({ seq: 101, commentaryStatus: 'pending', commentary: null });
    const b102 = makeBall({ seq: 102, commentaryStatus: 'pending', commentary: null });

    let state = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: makeScorecard(102, [b101, b102]),
    });
    state = liveMatchReducer(state, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 103, commentaryStatus: 'pending', commentary: null }),
    });
    expect(state.lastAnimatedSeq).toBe(103);
    expect(state.lastAppliedSeq).toBe(103);

    // Ball 102 commentary arrives before 101 (out-of-order completion).
    const u102: WsCommentaryUpdatedFrame = {
      type: 'commentary_updated',
      matchId: 'demo',
      cycleNumber: 1,
      commentarySeq: 10,
      ballSeq: 102,
      commentary: 'AI line for 102.',
      commentaryStatus: 'ready',
      source: 'ai',
    };
    const u101: WsCommentaryUpdatedFrame = {
      type: 'commentary_updated',
      matchId: 'demo',
      cycleNumber: 1,
      commentarySeq: 11,
      ballSeq: 101,
      commentary: 'Fallback line for 101.',
      commentaryStatus: 'failed',
      source: 'fallback',
    };

    state = liveMatchReducer(state, { type: 'APPLY_COMMENTARY_UPDATE', update: u102 });
    state = liveMatchReducer(state, { type: 'APPLY_COMMENTARY_UPDATE', update: u101 });

    expect(state.feedDeliveries.map((b) => b.seq)).toEqual([101, 102, 103]);
    expect(state.feedDeliveries[0]?.commentaryStatus).toBe('failed');
    expect(state.feedDeliveries[0]?.commentary).toBe('Fallback line for 101.');
    expect(state.feedDeliveries[1]?.commentaryStatus).toBe('ready');
    expect(state.feedDeliveries[1]?.commentary).toBe('AI line for 102.');
    expect(state.hasVerifiedAiCommentary).toBe(true);
    expect(state.lastCommentarySeq).toBe(11);
    expect(state.lastAppliedSeq).toBe(103);
    expect(state.lastAnimatedSeq).toBe(103);

    // Duplicate update is ignored.
    const afterDupe = liveMatchReducer(state, { type: 'APPLY_COMMENTARY_UPDATE', update: u102 });
    expect(afterDupe).toBe(state);

    // Stale scorecard snapshot with pending commentary must NOT overwrite ready OR failed fallback.
    const afterStaleSnapshot = liveMatchReducer(state, {
      type: 'APPLY_SCORECARD',
      scorecard: makeScorecard(103, [
        makeBall({ seq: 101, commentaryStatus: 'pending', commentary: null }),
        makeBall({ seq: 102, commentaryStatus: 'pending', commentary: null }),
      ]),
    });
    expect(afterStaleSnapshot.feedDeliveries[0]?.commentary).toBe('Fallback line for 101.');
    expect(afterStaleSnapshot.feedDeliveries[0]?.commentaryStatus).toBe('failed');
    expect(afterStaleSnapshot.feedDeliveries[1]?.commentary).toBe('AI line for 102.');
    expect(afterStaleSnapshot.feedDeliveries[1]?.commentaryStatus).toBe('ready');
  });

  it('buffers early commentary updates without creating phantom rows and ignores old-cycle updates', () => {
    let state = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: makeScorecard(10, [makeBall({ seq: 10, cycleNumber: 2, cycleId: 'cycle-2' })], 2),
    });

    // Old-cycle update advances cursor only.
    state = liveMatchReducer(state, {
      type: 'APPLY_COMMENTARY_UPDATE',
      update: {
        type: 'commentary_updated',
        matchId: 'demo',
        cycleNumber: 1,
        commentarySeq: 5,
        ballSeq: 10,
        commentary: 'Old cycle line',
        commentaryStatus: 'ready',
        source: 'ai',
      },
    });
    expect(state.lastCommentarySeq).toBe(5);
    expect(state.feedDeliveries[0]?.commentary).toBeNull();

    // Early update for ball 11 before ball 11 arrives.
    state = liveMatchReducer(state, {
      type: 'APPLY_COMMENTARY_UPDATE',
      update: {
        type: 'commentary_updated',
        matchId: 'demo',
        cycleNumber: 2,
        commentarySeq: 6,
        ballSeq: 11,
        commentary: 'Early AI line for 11',
        commentaryStatus: 'ready',
        source: 'ai',
      },
    });
    expect(state.feedDeliveries).toHaveLength(1);

    // Now ball 11 arrives and picks up the buffered update.
    state = liveMatchReducer(state, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 11, cycleNumber: 2, cycleId: 'cycle-2' }),
    });
    expect(state.feedDeliveries).toHaveLength(2);
    expect(state.feedDeliveries[1]?.commentary).toBe('Early AI line for 11');
    expect(state.feedDeliveries[1]?.commentaryStatus).toBe('ready');
    expect(Object.keys(state.pendingCommentaryUpdates)).toHaveLength(0);
  });

  it('keeps feed bounded at MAX_FEED_DELIVERIES and ignores obsolete out-of-window updates', () => {
    const balls = Array.from({ length: MAX_FEED_DELIVERIES + 10 }, (_, i) =>
      makeBall({ seq: i + 1 }),
    );
    let state = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: makeScorecard(MAX_FEED_DELIVERIES + 10, balls),
    });
    expect(state.feedDeliveries).toHaveLength(MAX_FEED_DELIVERIES);
    expect(state.feedDeliveries[0]?.seq).toBe(11);

    state = liveMatchReducer(state, {
      type: 'APPLY_COMMENTARY_UPDATE',
      update: {
        type: 'commentary_updated',
        matchId: 'demo',
        cycleNumber: 1,
        commentarySeq: 20,
        ballSeq: 3,
        commentary: 'Old ball out of window',
        commentaryStatus: 'ready',
        source: 'ai',
      },
    });
    expect(state.feedDeliveries).toHaveLength(MAX_FEED_DELIVERIES);
    expect(state.lastCommentarySeq).toBe(20);
  });
});

describe('Commentary Formatting, Filters & Over Summaries', () => {
  it('distinguishes ready AI commentary from failed fallback and pending factual descriptions', () => {
    expect(
      formatFactualCommentary(
        makeBall({ commentaryStatus: 'ready', commentary: 'AI boundary line.' }),
      ),
    ).toEqual({ text: 'AI boundary line.', isAiGenerated: true });

    expect(
      formatFactualCommentary(
        makeBall({ commentaryStatus: 'failed', commentary: 'Mitchell Harper to Aarav Kulkarni, no run.' }),
      ),
    ).toEqual({ text: 'Mitchell Harper to Aarav Kulkarni, no run.', isAiGenerated: false });

    expect(
      formatFactualCommentary(makeBall({ commentaryStatus: 'pending', commentary: null, totalRuns: 0 })),
    ).toEqual({ text: 'No run.', isAiGenerated: false });
  });

  it('filters four boundaries, sixes, wickets, extras, and key moments accurately', () => {
    const fourRunAllRun = makeBall({ seq: 1, runsOffBat: 4, totalRuns: 4, boundary: null });
    const boundaryFour = makeBall({ seq: 2, runsOffBat: 4, totalRuns: 4, boundary: 4 });
    const boundarySix = makeBall({ seq: 3, runsOffBat: 6, totalRuns: 6, boundary: 6 });
    const wicket = makeBall({ seq: 4, isWicket: true, wicketType: 'bowled' });
    const wide = makeBall({ seq: 5, extras: 2, extrasType: 'wide', totalRuns: 2, isLegal: false });

    expect(matchesCommentaryFilter(fourRunAllRun, 'fours')).toBe(false);
    expect(matchesCommentaryFilter(boundaryFour, 'fours')).toBe(true);
    expect(matchesCommentaryFilter(boundarySix, 'sixes')).toBe(true);
    expect(matchesCommentaryFilter(wicket, 'wickets')).toBe(true);
    expect(matchesCommentaryFilter(wide, 'extras')).toBe(true);
    expect(matchesCommentaryFilter(boundaryFour, 'key_moments')).toBe(true);
    expect(matchesCommentaryFilter(wide, 'key_moments')).toBe(false);
  });

  it('computes completed over summaries safely and omits incomplete or boundary-ambiguous overs', () => {
    // Over 0 starting at seq 1 with a leading wide (7 deliveries total)
    const over0 = [
      makeBall({ seq: 1, over: 0, ball: 1, isLegal: false, extras: 1, extrasType: 'wide', totalRuns: 1 }),
      makeBall({ seq: 2, over: 0, ball: 1, totalRuns: 1, runsOffBat: 1 }),
      makeBall({ seq: 3, over: 0, ball: 2, totalRuns: 0 }),
      makeBall({ seq: 4, over: 0, ball: 3, totalRuns: 4, boundary: 4, runsOffBat: 4 }),
      makeBall({ seq: 5, over: 0, ball: 4, totalRuns: 0 }),
      makeBall({ seq: 6, over: 0, ball: 5, totalRuns: 1, runsOffBat: 1 }),
      makeBall({ seq: 7, over: 0, ball: 6, totalRuns: 0, isWicket: true, wicketType: 'bowled' }),
    ];

    const map = buildCompletedOverSummaryMap(over0, true);
    expect(map.size).toBe(1);
    const sum = map.get(7);
    expect(sum?.totalRuns).toBe(7);
    expect(sum?.wickets).toBe(1);
    expect(sum?.deliveries).toHaveLength(7);

    // Partial window starting at over 5 (seq 31..36) without seq 30 cannot prove no leading wide at seq 30.
    const over5Partial = Array.from({ length: 6 }, (_, i) =>
      makeBall({ seq: 31 + i, over: 5, ball: i + 1, totalRuns: 1 }),
    );
    const partialMap = buildCompletedOverSummaryMap(over5Partial, false);
    expect(partialMap.size).toBe(0);
  });
});

describe('Commentary continuity', () => {
  const update = {
    type: 'commentary_updated', matchId: 'demo', cycleNumber: 2, ballSeq: 12,
    commentarySeq: 1, commentary: 'A single.', commentaryStatus: 'ready', source: 'ai',
  } as const;

  it('rejects skipped publications, mismatched sources and misleading pagination', () => {
    const page = { matchId: 'demo', latestCommentarySeq: 1, updates: [update],
      pagination: { hasMore: false, nextSince: 1 } };
    expect(validateCommentaryPage(page, 'demo', 0)).toEqual([update]);
    expect(() => validateCommentaryPage({ ...page, latestCommentarySeq: 2 }, 'demo', 0)).toThrow();
    expect(() => validateCommentaryPage({ ...page, updates: [{ ...update, commentarySeq: 2 }] }, 'demo', 0)).toThrow();
    expect(() => validateCommentaryPage({ ...page, updates: [{ ...update, source: 'fallback' }] }, 'demo', 0)).toThrow();
  });

  it.each(['socket', 'snapshot'])('retains early next-cycle lines during %s rollover', (path) => {
    const before = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD', scorecard: makeScorecard(11, [makeBall({ seq: 11 })]),
    });
    const pending = liveMatchReducer(before, { type: 'APPLY_COMMENTARY_UPDATE', update });
    expect(pending.hasVerifiedAiCommentary).toBe(false);
    const ball = makeBall({ seq: 12, cycleNumber: 2, cycleId: 'cycle-2' });
    const next = liveMatchReducer(pending, path === 'socket'
      ? { type: 'APPLY_BALL', ball }
      : { type: 'APPLY_SCORECARD', scorecard: makeScorecard(12, [ball], 2) });
    expect(next.feedDeliveries.map(b => b.commentary)).toEqual(['A single.']);
    expect(next.pendingCommentaryUpdates).toEqual({});
    expect(next.hasVerifiedAiCommentary).toBe(true);
  });

  it('does not count an opening over when a leading wide is missing', () => {
    const partial = Array.from({ length: 6 }, (_, i) =>
      makeBall({ seq: i + 2, over: 0, ball: i + 1, totalRuns: 1 }));
    expect(buildCompletedOverSummaryMap(partial, true).size).toBe(0);
  });
});

it('keeps wides separate from legal slots and ends a winning over without phantom balls', () => {
  const props = {
    deliveries: [makeBall(), makeBall({seq:2,isLegal:false,extrasType:'wide',extras:1,totalRuns:1})],
    playerNamesById: new Map<string,string>(), overNumber: 0, lastAnimatedSeq: null,
  };
  const live = renderToStaticMarkup(createElement(CurrentOverStrip,props));
  expect(live.match(/○/g)).toHaveLength(5);
  expect(live.match(/role="listitem"/g)).toHaveLength(2);
  const final = renderToStaticMarkup(createElement(CurrentOverStrip,{...props,inningsFinished:true}));
  expect(final).not.toContain('○');
  expect(final).toContain('latest delivery');
});

it('links only the mounted match panel and announces unread sections', () => {
  const html = renderToStaticMarkup(createElement(MatchNavigation, {
    activeTab:'live',onSelectTab:()=>{},chatUnreadCount:2,hasRecapIndicator:true,
  }));
  expect(html.match(/aria-controls=/g)).toHaveLength(1);
  expect(html).toContain('aria-controls="tabpanel-live"');
  expect(html).toContain('Fan Chat, 2 unread messages');
  expect(html).toContain('Recap, new innings recap available');
});

it.each([25, 26])('renders only the latest 20 commentary deliveries at sequence %i', edge => {
  const html = renderToStaticMarkup(createElement(CommentaryFeed, {
    matchId: 'demo',
    cycleId: 'cycle-1',
    deliveriesOldestFirst: Array.from({ length: edge }, (_, i) =>
      makeBall({ seq: i + 1, label: `Delivery-${i + 1}-label` })),
    playerNamesById: new Map(),
    battingTeamByInnings: new Map(),
  }));
  expect(new Set(html.match(/Delivery-\d+-label/g)).size).toBe(20);
  expect(html).toContain(`Delivery-${edge}-label`);
  expect(html).toContain(`Delivery-${edge - 19}-label`);
  expect(html).not.toContain(`Delivery-${edge - 20}-label`);
  expect(html).toContain('Load earlier balls');
  expect(html).toMatch(/role="region" aria-label="Ball-by-ball commentary" tabindex="0"/i);
  expect(html).not.toContain('Jump to live');
});
