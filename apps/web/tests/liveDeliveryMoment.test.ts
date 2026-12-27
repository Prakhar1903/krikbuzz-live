import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PublicBall } from '../src/types/liveMatch';
import { initialLiveMatchState, liveMatchReducer } from '../src/utils/liveMatchReducer';
import {
  advanceLiveMoment,
  classifyLiveDelivery,
  createMomentExpiry,
  type LiveMomentObservation,
  type LiveMomentTracker,
} from '../src/utils/liveDeliveryMoment';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  return {
    id: `ball-${overrides.seq ?? 1}`,
    matchId: 'demo',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    seq: 1,
    innings: 1,
    over: 0,
    ball: 1,
    label: '0.1',
    batterId: 'IND-01',
    nonStrikerId: 'IND-02',
    bowlerId: 'AUS-08',
    runsOffBat: 0,
    penaltyRuns: 0,
    runsRun: 0,
    boundary: null,
    extras: 0,
    extrasType: null,
    totalRuns: 0,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    isFreeHit: false,
    scoreAfter: { runs: 0, wickets: 0, legalBalls: 1, overs: '0.1' },
    tracking: null,
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

function observe(overrides: Partial<LiveMomentObservation> = {}): LiveMomentObservation {
  return {
    initialized: true,
    cursorEpoch: 0,
    lastAppliedSeq: 10,
    lastAnimatedSeq: null,
    matchId: 'demo',
    activeCycleId: 'cycle-1',
    activeInnings: 1,
    feedDeliveries: [],
    visible: true,
    ...overrides,
  };
}

function bootstrap(observation: LiveMomentObservation): LiveMomentTracker {
  return advanceLiveMoment(null, observation);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('classifyLiveDelivery', () => {
  it('marks a team fifty only on the crossing delivery and prioritizes a wicket', () => {
    const crossing=makeBall({totalRuns:2,scoreAfter:{runs:101,wickets:1,legalBalls:75,overs:'12.3'}});
    expect(classifyLiveDelivery(crossing)?.kind).toBe('milestone');
    expect(classifyLiveDelivery({...crossing,totalRuns:1})).toBeNull();
    expect(classifyLiveDelivery({...crossing,isWicket:true})?.kind).toBe('wicket');
  });

  it('uses explicit boundary and wicket fields instead of run totals', () => {
    expect(classifyLiveDelivery(makeBall({ boundary: 4, totalRuns: 4 }))?.kind).toBe('four');
    expect(classifyLiveDelivery(makeBall({ boundary: 6, totalRuns: 6 }))?.kind).toBe('six');
    expect(classifyLiveDelivery(makeBall({ totalRuns: 4 }))).toBeNull();
    expect(classifyLiveDelivery(makeBall({ totalRuns: 4, extrasType: 'wide', extras: 4 }))).toBeNull();
    expect(classifyLiveDelivery(makeBall({ totalRuns: 4, extrasType: 'leg_bye', extras: 4 }))).toBeNull();
    expect(classifyLiveDelivery(makeBall({ totalRuns: 4, runsRun: 4 }))).toBeNull();
    expect(
      classifyLiveDelivery(makeBall({ totalRuns: 4, extrasType: 'no_ball', extras: 1, runsOffBat: 3 })),
    ).toBeNull();
  });

  it('annotates a no-ball six and gives a conflicting wicket priority', () => {
    expect(
      classifyLiveDelivery(
        makeBall({ boundary: 6, totalRuns: 7, extrasType: 'no_ball', extras: 1, runsOffBat: 6 }),
      ),
    ).toMatchObject({ kind: 'six', annotation: 'no-ball' });

    expect(
      classifyLiveDelivery(
        makeBall({ boundary: 6, isWicket: true, wicketType: 'caught', isFreeHit: true }),
      )?.kind,
    ).toBe('wicket');
  });

  it('keeps explicit boundaries valid on free hits', () => {
    expect(
      classifyLiveDelivery(makeBall({ boundary: 4, isFreeHit: true }))?.kind,
    ).toBe('four');
  });
});

describe('live delivery moment tracking', () => {
  it('baselines snapshots and replay, then emits only the post-recovery live delivery', () => {
    let tracker = bootstrap(
      observe({
        lastAppliedSeq: 10,
        feedDeliveries: [makeBall({ seq: 10, boundary: 4 })],
      }),
    );
    expect(tracker.moment).toBeNull();

    tracker = advanceLiveMoment(
      tracker,
      observe({
        lastAppliedSeq: 12,
        feedDeliveries: [makeBall({ seq: 11, boundary: 6 }), makeBall({ seq: 12, boundary: 4 })],
      }),
    );
    expect(tracker.moment).toBeNull();
    expect(tracker.observedSeq).toBe(12);

    tracker = advanceLiveMoment(
      tracker,
      observe({
        lastAppliedSeq: 13,
        lastAnimatedSeq: 13,
        feedDeliveries: [makeBall({ seq: 13, boundary: 6 })],
      }),
    );
    expect(tracker.moment).toMatchObject({ kind: 'six', ball: { seq: 13 } });
  });

  it('does not re-emit duplicates, replayed frames, or commentary-only changes', () => {
    const first = makeBall({ seq: 11, boundary: 4 });
    const previous = advanceLiveMoment(
      bootstrap(observe()),
      observe({ lastAppliedSeq: 11, lastAnimatedSeq: 11, feedDeliveries: [first] }),
    );
    const duplicateState = liveMatchReducer(
      {
        ...initialLiveMatchState,
        initialized: true,
        lastAppliedSeq: 11,
        activeCycleId: 'cycle-1',
        feedDeliveries: [first],
        lastAnimatedSeq: 11,
      },
      { type: 'APPLY_BALL', ball: first, isReplay: false },
    );
    expect(duplicateState.lastAnimatedSeq).toBe(11);

    const replayed = advanceLiveMoment(
      previous,
      observe({
        lastAppliedSeq: 12,
        lastAnimatedSeq: 11,
        feedDeliveries: [first, makeBall({ seq: 12, boundary: 6 })],
      }),
    );
    expect(replayed.moment?.id).toBe(previous.moment?.id);
    expect(replayed.observedSeq).toBe(12);
  });

  it('does not celebrate a hidden delivery when visibility returns', () => {
    let tracker = bootstrap(observe());
    tracker = advanceLiveMoment(
      tracker,
      observe({
        lastAppliedSeq: 11,
        lastAnimatedSeq: 11,
        feedDeliveries: [makeBall({ seq: 11, boundary: 4 })],
        visible: false,
      }),
    );
    expect(tracker.moment).toBeNull();

    tracker = advanceLiveMoment(
      tracker,
      observe({
        lastAppliedSeq: 11,
        lastAnimatedSeq: 11,
        feedDeliveries: [makeBall({ seq: 11, boundary: 4 })],
        visible: true,
      }),
    );
    expect(tracker.moment).toBeNull();
  });

  it('distinguishes repeated over labels by committed sequence', () => {
    let tracker = bootstrap(observe());
    tracker = advanceLiveMoment(
      tracker,
      observe({ lastAppliedSeq: 11, lastAnimatedSeq: 11, feedDeliveries: [makeBall({ seq: 11, label: '0.1', boundary: 4 })] }),
    );
    const firstId = tracker.moment?.id;

    tracker = advanceLiveMoment(
      tracker,
      observe({ lastAppliedSeq: 12, lastAnimatedSeq: 12, feedDeliveries: [makeBall({ seq: 12, label: '0.1', boundary: 6 })] }),
    );
    expect(tracker.moment?.id).not.toBe(firstId);
    expect(tracker.moment?.ball.label).toBe('0.1');
  });

  it('preserves a live final delivery during rollover, then clears it when recovery advances', () => {
    let tracker = bootstrap(observe());
    tracker = advanceLiveMoment(
      tracker,
      observe({ lastAppliedSeq: 11, lastAnimatedSeq: 11, feedDeliveries: [makeBall({ seq: 11, isWicket: true })] }),
    );
    tracker = advanceLiveMoment(
      tracker,
      observe({
        lastAppliedSeq: 11,
        lastAnimatedSeq: 11,
        activeInnings: 2,
        feedDeliveries: [makeBall({ seq: 11, isWicket: true })],
      }),
    );
    expect(tracker.moment?.kind).toBe('wicket');

    tracker = advanceLiveMoment(
      tracker,
      observe({ lastAppliedSeq: 12, lastAnimatedSeq: 11, activeInnings: 2 }),
    );
    expect(tracker.moment).toBeNull();
  });
});

describe('live delivery moment expiry', () => {
  it('replaces earlier timers and ignores stale callbacks', () => {
    vi.useFakeTimers();
    const expired: string[] = [];
    const expiry = createMomentExpiry(() => expired.push('current'));

    expiry.schedule();
    vi.advanceTimersByTime(500);
    expiry.schedule();
    vi.advanceTimersByTime(500);
    expect(expired).toEqual([]);
    vi.advanceTimersByTime(450);
    expect(expired).toEqual(['current']);
    expiry.dispose();
  });

  it('cleans up the pending timer on unmount', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    const expiry = createMomentExpiry(onExpire);
    expiry.schedule();
    expiry.dispose();
    vi.advanceTimersByTime(1_000);
    expect(onExpire).not.toHaveBeenCalled();
  });
});
