import { describe, expect, it } from 'vitest';
import type { PublicChatMessage } from '../src/types/chat';
import type { PublicBall, ScorecardResponse } from '../src/types/liveMatch';
import {
  composeReferencedText,
  createDeliveryReference,
  getReferencedDraftCodePointLength,
} from '../src/utils/chatDeliveryReference';
import { insertSuggestionAtCursor, validateChatDraft } from '../src/utils/chatHelpers';
import {
  buildRecentCompletedOvers,
  deriveCricketMoments,
  isOverProvablyComplete,
  resolveDeliveryBattingTeam,
} from '../src/utils/chatMoments';
import { deriveContextualSuggestions } from '../src/utils/chatSuggestions';
import { mergeChatTimeline } from '../src/utils/chatTimeline';
import {
  createInitialFanChatState,
  fanChatReducer,
  MAX_PENDING_BUFFER_MESSAGES,
} from '../src/utils/fanChatReducer';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  const seq = overrides.seq ?? 1;
  return {
    id: overrides.id ?? `ball-${seq}`,
    matchId: overrides.matchId ?? 'demo',
    cycleId: overrides.cycleId ?? 'cycle-1',
    cycleNumber: overrides.cycleNumber ?? 1,
    seq,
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
    tracking: null,
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: overrides.createdAt ?? '2026-12-23T10:00:00.000Z',
  };
}

function makeScorecard(overrides: Partial<ScorecardResponse['match']> = {}): ScorecardResponse {
  return {
    match: {
      id: 'demo',
      teamA: 'India',
      teamB: 'Australia',
      format: 'T20',
      venue: 'Mumbai',
      status: 'live',
      cycleId: 'cycle-1',
      cycleNumber: 1,
      latestSeq: 10,
      lastUpdatedAt: '2026-12-23T10:00:00.000Z',
      ...overrides,
    },
    currentInnings: {
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      runs: 50,
      wickets: 1,
      legalBalls: 30,
      overs: '5.0',
      totalDeliveries: 30,
      currentRunRate: 10,
      target: null,
      runsRequired: null,
      ballsRemaining: 90,
      requiredRunRate: null,
      freeHitPending: false,
      currentPartnership: { batter1Id: 'IND-01', batter2Id: 'IND-02', runs: 20, balls: 12 },
      striker: { id: 'IND-01', name: 'Aarav Kulkarni' },
      nonStriker: { id: 'IND-02', name: 'Rohan Deshmukh' },
      currentBowler: { id: 'AUS-08', name: 'Liam Vance' },
      currentOverDeliveries: [],
      battingScorecard: [],
      bowlingScorecard: [],
      fallOfWickets: [],
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0, total: 0 },
    },
    completedInnings: [],
    recentDeliveries: [],
    result: null,
  };
}

function makeMsg(
  chatSeq: number,
  createdAt: string,
  text = `Msg ${chatSeq}`,
  authorId = 'user-1',
): PublicChatMessage {
  return {
    id: `msg-${chatSeq}`,
    matchId: 'demo',
    chatSeq,
    text,
    author: { id: authorId, name: authorId === 'user-1' ? 'Aarav' : 'Riya' },
    createdAt,
  };
}

const NAMES = new Map<string, string>([
  ['IND-01', 'Aarav Kulkarni'],
  ['IND-02', 'Rohan Deshmukh'],
]);

describe('Session 4.3B — Cricket Moment Detection & Over Completeness', () => {
  it('detects boundary 4 and 6 only from boundary field, ignoring extras totals', () => {
    const balls = [
      makeBall({ seq: 1, label: '0.1', totalRuns: 4, extras: 4, extrasType: 'bye', boundary: null }),
      makeBall({ seq: 2, label: '0.2', totalRuns: 6, extras: 6, extrasType: 'wide', boundary: null, isLegal: false }),
      makeBall({ seq: 3, label: '0.3', runsOffBat: 4, totalRuns: 4, boundary: 4 }),
      makeBall({ seq: 4, label: '0.4', runsOffBat: 6, totalRuns: 6, boundary: 6 }),
    ];
    const moments = deriveCricketMoments({
      deliveries: balls,
      scorecard: makeScorecard(),
      playerNamesById: NAMES,
      activeCycleId: 'cycle-1',
    });
    expect(moments.map((m) => [m.ballSeq, m.kind])).toEqual([
      [3, 'four'],
      [4, 'six'],
    ]);
  });

  it('detects wicket with or without player name and ignores free-hit wickets', () => {
    const balls = [
      makeBall({ seq: 1, label: '1.1', isWicket: true, wicketType: 'bowled', batterId: 'UNKNOWN' }),
      makeBall({ seq: 2, label: '1.2', isWicket: true, wicketType: 'caught', isFreeHit: true }),
    ];
    const moments = deriveCricketMoments({
      deliveries: balls,
      scorecard: makeScorecard(),
      playerNamesById: NAMES,
      activeCycleId: 'cycle-1',
    });
    expect(moments).toHaveLength(1);
    expect(moments[0]?.kind).toBe('wicket');
    expect(moments[0]?.detail).toBe('Bowled');
  });

  it('rejects incomplete overs when a leading wide or middle ball is missing, and accepts provably complete overs', () => {
    // Over 0 starts at seq 1 (match start) with 1 wide + 6 legal balls = 7 deliveries
    const over0 = [
      makeBall({ seq: 1, over: 0, ball: 0, label: '0.1', isLegal: false, extras: 2, extrasType: 'wide', totalRuns: 2, scoreAfter: { runs: 2, wickets: 0, legalBalls: 0, overs: '0.0' } }),
      makeBall({ seq: 2, over: 0, ball: 1, label: '0.1', totalRuns: 1, scoreAfter: { runs: 3, wickets: 0, legalBalls: 1, overs: '0.1' } }),
      makeBall({ seq: 3, over: 0, ball: 2, label: '0.2', totalRuns: 0, scoreAfter: { runs: 3, wickets: 0, legalBalls: 2, overs: '0.2' } }),
      makeBall({ seq: 4, over: 0, ball: 3, label: '0.3', totalRuns: 1, scoreAfter: { runs: 4, wickets: 0, legalBalls: 3, overs: '0.3' } }),
      makeBall({ seq: 5, over: 0, ball: 4, label: '0.4', totalRuns: 0, scoreAfter: { runs: 4, wickets: 0, legalBalls: 4, overs: '0.4' } }),
      makeBall({ seq: 6, over: 0, ball: 5, label: '0.5', totalRuns: 2, scoreAfter: { runs: 6, wickets: 0, legalBalls: 5, overs: '0.5' } }),
      makeBall({ seq: 7, over: 0, ball: 6, label: '0.6', totalRuns: 1, scoreAfter: { runs: 7, wickets: 0, legalBalls: 6, overs: '1.0' } }),
    ];
    expect(isOverProvablyComplete(over0, undefined)).toBe(true);

    // Drop the leading wide -> cannot prove over 0 didn't have a leading wide!
    expect(isOverProvablyComplete(over0.slice(1), undefined)).toBe(false);

    // Missing middle ball (seq 10 skipped) in over 1
    const over1MissingMiddle = [
      makeBall({ seq: 8, over: 1, ball: 1, label: '1.1', totalRuns: 1, scoreAfter: { runs: 8, wickets: 0, legalBalls: 7, overs: '1.1' } }),
      makeBall({ seq: 9, over: 1, ball: 2, label: '1.2', totalRuns: 1, scoreAfter: { runs: 9, wickets: 0, legalBalls: 8, overs: '1.2' } }),
      makeBall({ seq: 11, over: 1, ball: 4, label: '1.4', totalRuns: 1, scoreAfter: { runs: 11, wickets: 0, legalBalls: 10, overs: '1.4' } }),
      makeBall({ seq: 12, over: 1, ball: 5, label: '1.5', totalRuns: 1, scoreAfter: { runs: 12, wickets: 0, legalBalls: 11, overs: '1.5' } }),
      makeBall({ seq: 13, over: 1, ball: 6, label: '1.6', totalRuns: 1, scoreAfter: { runs: 13, wickets: 0, legalBalls: 12, overs: '2.0' } }),
    ];
    expect(isOverProvablyComplete(over1MissingMiddle, over0[over0.length - 1])).toBe(false);

    const recent = buildRecentCompletedOvers({
      deliveries: [...over0, ...over1MissingMiddle],
      activeCycleId: 'cycle-1',
      inningsNumber: 1,
    });
    expect(recent).toEqual([{ overNumber: 0, displayOver: 1, totalRuns: 7, wickets: 0 }]);
  });

  it('prevents false milestone attribution across missing deliveries and emits milestones once', () => {
    const balls = [
      makeBall({ seq: 1, cycleId: 'cycle-0', boundary: 6 }),
      makeBall({ seq: 10, innings: 1, totalRuns: 1, scoreAfter: { runs: 49, wickets: 1, legalBalls: 28, overs: '4.4' } }),
      // Missing deliveries between seq 10 (runs=49) and seq 15 (runs=58, totalRuns=1) -> must NOT falsely claim seq 15 crossed 50!
      makeBall({ seq: 15, innings: 1, totalRuns: 1, scoreAfter: { runs: 58, wickets: 1, legalBalls: 33, overs: '5.3' } }),
      // Real crossing of 100 via extras
      makeBall({ seq: 25, innings: 1, totalRuns: 2, extras: 2, extrasType: 'wide', isLegal: false, scoreAfter: { runs: 101, wickets: 1, legalBalls: 50, overs: '8.2' } }),
      makeBall({ seq: 26, innings: 1, totalRuns: 0, scoreAfter: { runs: 101, wickets: 1, legalBalls: 51, overs: '8.3' } }),
    ];
    const moments = deriveCricketMoments({
      deliveries: balls,
      scorecard: makeScorecard(),
      playerNamesById: NAMES,
      activeCycleId: 'cycle-1',
    });
    expect(moments.map((m) => [m.ballSeq, m.kind, m.heading])).toEqual([
      [25, 'team_milestone', 'INDIA REACH 100'],
    ]);
  });

  it('resolves batting team authoritatively during innings transitions without hardcoding names', () => {
    const sc = makeScorecard({ teamA: 'Titans', teamB: 'Royals' });
    const inn2Ball = makeBall({ seq: 121, innings: 2, cycleId: 'cycle-1' });
    expect(resolveDeliveryBattingTeam(inn2Ball, sc)).toBe('Royals');
    expect(resolveDeliveryBattingTeam(inn2Ball, null)).toBe('Innings 2');
  });
});

describe('Session 4.3B — Mixed Timeline & Collapsing', () => {
  it('collapses consecutive moments to the latest event with earlier count so newer action stays fresh', () => {
    const balls = [
      makeBall({ seq: 1, label: '2.3', isWicket: true, wicketType: 'caught', createdAt: '2026-12-23T10:00:02.000Z' }),
      makeBall({ seq: 2, label: '3.2', boundary: 6, createdAt: '2026-12-23T10:00:04.000Z' }),
    ];
    const moments = deriveCricketMoments({
      deliveries: balls,
      scorecard: makeScorecard(),
      playerNamesById: NAMES,
      activeCycleId: 'cycle-1',
    });
    const items = mergeChatTimeline({
      messages: [makeMsg(1, '2026-12-23T10:00:00.000Z'), makeMsg(2, '2026-12-23T10:00:10.000Z')],
      moments,
    });
    const momentItems = items.filter((i) => i.type === 'moment');
    expect(momentItems).toHaveLength(1);
    expect(momentItems[0]?.moment.kind).toBe('six');
    expect(momentItems[0]?.collapsedEarlierCount).toBe(1);
  });

  it('bounds pendingBuffer on repeated initial history failures and suppresses replay animations', () => {
    let state = createInitialFanChatState('demo');
    for (let i = 1; i <= MAX_PENDING_BUFFER_MESSAGES + 25; i += 1) {
      state = fanChatReducer(state, {
        type: 'APPLY_WS_MESSAGE',
        message: makeMsg(i, '2026-12-23T10:00:00.000Z', `M${i}`, 'user-2'),
        currentUserId: 'user-1',
        isChatVisible: false,
      });
    }
    expect(state.pendingBuffer).toHaveLength(MAX_PENDING_BUFFER_MESSAGES);

    let liveState = createInitialFanChatState('demo');
    liveState = fanChatReducer(liveState, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeMsg(1, '2026-12-23T10:00:00.000Z')],
      hasOlder: false,
      oldestChatSeq: 1,
      safeCursor: 1,
    });
    liveState = fanChatReducer(liveState, {
      type: 'APPLY_WS_MESSAGE',
      message: makeMsg(2, '2026-12-23T10:00:05.000Z', 'Replayed', 'user-2'),
      currentUserId: 'user-1',
      isChatVisible: true,
      isReplay: true,
    });
    expect(liveState.lastAnimatedChatSeq).toBe(0);
  });
});

describe('Session 4.3B — Authoritative Reaction Context & Delivery References', () => {
  it('keeps selected wicket suggestions even after a live six arrives, and restores live context when cleared', () => {
    const wicketBall = makeBall({
      seq: 15,
      label: '2.3',
      isWicket: true,
      wicketType: 'caught',
      scoreAfter: { runs: 17, wickets: 1, legalBalls: 15, overs: '2.3' },
    });
    const sixBall = makeBall({
      seq: 20,
      label: '3.2',
      boundary: 6,
      scoreAfter: { runs: 29, wickets: 1, legalBalls: 20, overs: '3.2' },
    });

    const wicketRef = createDeliveryReference({
      ball: wicketBall,
      battingTeam: 'India',
      batterName: 'Rohan Deshmukh',
    });
    expect(wicketRef.prefix).toBe('[C1 · IND · 2.3 · WICKET]');

    // With wicketRef selected, even when sixBall + freeHitPending are live, suggestions stay wicket-specific!
    const selectedRes = deriveContextualSuggestions({
      selectedReference: wicketRef,
      latestBall: sixBall,
      freeHitPending: true,
    });
    expect(selectedRes.contextLabel).toBe('Reacting to 2.3 · WICKET');
    expect(selectedRes.suggestions.some((s) => s.label.includes('wicket'))).toBe(true);
    expect(selectedRes.suggestions.some((s) => s.label.includes('six'))).toBe(false);

    // Removing the reference restores latest-ball (six) suggestions
    const liveRes = deriveContextualSuggestions({
      selectedReference: null,
      latestBall: sixBall,
      freeHitPending: false,
    });
    expect(liveRes.contextLabel).toBe('Latest ball · 3.2');
    expect(liveRes.suggestions[0]?.label).toContain('six');

    // Ordinary single still provides stable generic/run suggestions
    const singleRes = deriveContextualSuggestions({
      selectedReference: null,
      latestBall: makeBall({ seq: 21, label: '3.3', totalRuns: 1 }),
    });
    expect(singleRes.suggestions.length).toBeGreaterThan(0);
  });

  it('inserts suggestions cleanly at beginning, middle, selection, and respects 300-code-point limit with prefix', () => {
    expect(insertSuggestionAtCursor('brilliant!', 'That was', 0, 0).text).toBe('That was brilliant!');
    expect(insertSuggestionAtCursor('That  brilliant!', 'was', 5, 5).text).toBe('That was brilliant!');
    expect(insertSuggestionAtCursor('Replace me!', 'Keep', 0, 7).text).toBe('Keep me!');

    const ref = createDeliveryReference({
      ball: makeBall({ seq: 40, label: '12.4', boundary: 6 }),
      battingTeam: 'India',
      batterName: 'Aarav Kulkarni',
    });
    const overLimitDraft = '🔥'.repeat(290);
    expect(getReferencedDraftCodePointLength(ref, overLimitDraft)).toBeGreaterThan(300);
    expect(validateChatDraft(composeReferencedText(ref, overLimitDraft)).valid).toBe(false);
  });
});
