import { describe, expect, it } from 'vitest';
import {
  advancePlaybackClock,
  buildDeliveryTimeline,
  classifyBatterShot,
  computeOutcomeTarget,
  computePitchBouncePoint,
  DELIVERY_DURATION_SEC,
  resolveCelebrationEvent,
  sampleBallPosition,
  sampleBowlerPose,
  sampleFielderAction,
  sampleRunnerPosition,
  sampleStrikerPose,
  type PlaybackClockState,
} from '../src/components/matches/stadium/deliveryAction';
import { computeFieldParticipants } from '../src/components/matches/stadium/fieldPositions';
import type { PublicBall } from '../src/types/liveMatch';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  return {
    id: 'b-1',
    matchId: 'demo',
    cycleId: 'c-1',
    cycleNumber: 1,
    seq: 42,
    innings: 1,
    over: 4,
    ball: 2,
    label: '4.2',
    batterId: 'IND-01',
    nonStrikerId: 'IND-02',
    bowlerId: 'AUS-06',
    runsOffBat: 4,
    penaltyRuns: 0,
    runsRun: 0,
    boundary: 4,
    extras: 0,
    extrasType: null,
    totalRuns: 4,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    isFreeHit: false,
    scoreAfter: { runs: 32, wickets: 1, legalBalls: 26, overs: '4.2' },
    tracking: {
      shotAngle: 45,
      distance: 66,
      pitchX: 0.2,
      pitchY: 0.4,
      speedKmh: 138.5,
      length: 'good',
      shotType: 'cover_drive',
    },
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: '2026-12-26T00:00:00.000Z',
    ...overrides,
  };
}

describe('Session 9.3 deliveryAction', () => {
  it('computes pitch bounce and outcome targets for boundaries, wickets, and dots', () => {
    const four = makeBall();
    const bounce = computePitchBouncePoint(four);
    expect(bounce[1]).toBe(0.04);
    expect(bounce[2]).toBeGreaterThan(-8.9);

    const fourTarget = computeOutcomeTarget(four);
    expect(Math.hypot(fourTarget[0], fourTarget[2] + 8.9)).toBeGreaterThanOrEqual(60);

    const wicketTarget = computeOutcomeTarget(makeBall({ isWicket: true, boundary: null, totalRuns: 0 }));
    expect(wicketTarget[2]).toBe(-10.1);

    const dotTarget = computeOutcomeTarget(makeBall({ boundary: null, totalRuns: 0 }));
    expect(dotTarget[2]).toBe(-12.0);
  });

  it('samples continuous 2.2s ball positions and hides after completion', () => {
    const participants = computeFieldParticipants(
      {
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        runs: 32,
        wickets: 1,
        overs: '4.2',
        currentOverRuns: 4,
        lastBall: null,
        status: 'live',
        cycleNumber: 1,
      },
      null,
    );
    const tl = buildDeliveryTimeline(makeBall({ boundary: 6, totalRuns: 6 }), participants, 10);
    expect(sampleBallPosition(tl, 0.2).visible).toBe(true);
    expect(sampleBallPosition(tl, 0.8).visible).toBe(true);
    const midSix = sampleBallPosition(tl, 1.55);
    expect(midSix.visible).toBe(true);
    expect(midSix.pos[1]).toBeGreaterThan(5); // lofted six arc
    expect(sampleBallPosition(tl, DELIVERY_DURATION_SEC + 0.1).visible).toBe(false);
  });

  it('classifies batter shots from stored delivery facts with neutral fallback', () => {
    expect(classifyBatterShot(makeBall({ tracking: { speedKmh: 140, pitchX: 0, pitchY: 0.5, shotType: 'pull', shotAngle: 0, distance: 0, length: 'good' } }))).toBe('pull_cut');
    expect(classifyBatterShot(makeBall({ boundary: 6, totalRuns: 6, tracking: { speedKmh: 140, pitchX: 0, pitchY: 0.5, shotType: null, shotAngle: 0, distance: 0, length: 'good' } }))).toBe('loft');
    expect(classifyBatterShot(makeBall({ boundary: 4, totalRuns: 4, tracking: { speedKmh: 140, pitchX: 0, pitchY: 0.5, shotType: 'cover_drive', shotAngle: 0, distance: 0, length: 'good' } }))).toBe('drive');
    expect(classifyBatterShot(makeBall({ boundary: null, totalRuns: 0, isWicket: false, tracking: null }))).toBe('block');
    expect(classifyBatterShot(makeBall({ boundary: null, totalRuns: 1, isWicket: false, tracking: null }))).toBe('neutral');
  });

  it('samples grounded bowler run-up, overarm release at 0.65s, and recovery', () => {
    const start = sampleBowlerPose(0);
    expect(start.zOffset).toBe(0);
    expect(start.yOffset).toBeGreaterThanOrEqual(0);

    const runUp = sampleBowlerPose(0.25);
    expect(runUp.zOffset).toBeGreaterThan(0);
    expect(runUp.yOffset).toBeGreaterThanOrEqual(0);

    const release = sampleBowlerPose(0.649);
    expect(release.zOffset).toBeCloseTo(1.6, 1);
    expect(release.rightArmX).toBeLessThan(-2.5);

    const end = sampleBowlerPose(DELIVERY_DURATION_SEC);
    expect(end.zOffset).toBe(0);
  });

  it('samples striker stance, backlift, contact swing at 1.15s, and recovery', () => {
    const stance = sampleStrikerPose('drive', 0.2);
    expect(stance.zOffset).toBe(0);

    const backlift = sampleStrikerPose('drive', 0.95);
    expect(backlift.rightArmX).toBeLessThan(-0.5);

    const contact = sampleStrikerPose('loft', 1.24);
    expect(contact.rightArmX).toBeGreaterThan(0.9);
    expect(contact.zOffset).toBeGreaterThan(0.1);

    const recovered = sampleStrikerPose('loft', DELIVERY_DURATION_SEC);
    expect(recovered.zOffset).toBe(0);
  });

  it('scales flight timing with speedKmh, varies bounce by length, and distinguishes four vs six vs caught', () => {
    const fastShort = buildDeliveryTimeline(
      makeBall({
        boundary: 4,
        totalRuns: 4,
        tracking: { speedKmh: 150, pitchX: 0, pitchY: 0.45, length: 'short', shotType: 'pull', shotAngle: 60, distance: 66 },
      }),
      [],
      0,
    );
    const slowYorker = buildDeliveryTimeline(
      makeBall({
        boundary: 6,
        totalRuns: 6,
        tracking: { speedKmh: 110, pitchX: 0, pitchY: 0.1, length: 'yorker', shotType: 'lofted', shotAngle: 10, distance: 80 },
      }),
      [],
      0,
    );
    expect(fastShort.contactAtSec).toBeLessThan(slowYorker.contactAtSec);
    expect(fastShort.bounceApexY).toBeGreaterThan(slowYorker.bounceApexY);

    // Grounded FOUR stays low on turf during post-contact travel
    const fourMid = sampleBallPosition(fastShort, 1.6);
    expect(fourMid.pos[1]).toBeLessThan(0.5);

    // Airborne SIX soars high
    const sixMid = sampleBallPosition(slowYorker, 1.6);
    expect(sixMid.pos[1]).toBeGreaterThan(5);

    // Caught wicket loops toward fielder instead of stumps
    const caught = buildDeliveryTimeline(
      makeBall({ isWicket: true, wicketType: 'caught', boundary: null, totalRuns: 0 }),
      [],
      0,
    );
    expect(caught.isCaught).toBe(true);
    expect(caught.outcomePos[2]).toBeGreaterThan(-10.1);
  });

  it('animates nearest fielder gathering/catching and batters running between creases', () => {
    const participants = computeFieldParticipants(
      {
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        runs: 32,
        wickets: 1,
        overs: '4.2',
        currentOverRuns: 1,
        lastBall: null,
        status: 'live',
        cycleNumber: 1,
      },
      null,
    );
    const single = buildDeliveryTimeline(
      makeBall({
        boundary: null,
        totalRuns: 1,
        runsOffBat: 1,
        runsRun: 1,
        tracking: { speedKmh: 132, pitchX: 0, pitchY: 0.5, length: 'good', shotType: 'cover_drive', shotAngle: -45, distance: 22 },
      }),
      participants,
      0,
    );
    expect(single.nearestFielderId).not.toBeNull();
    const fielderMove = sampleFielderAction(single, [-16.5, 0, 4.5], 0, 1.5);
    expect(fielderMove).not.toBeNull();

    const strikerRun = sampleRunnerPosition(single, 'striker', [-0.4, 0, -8.9], 1.7);
    const nonStrikerRun = sampleRunnerPosition(single, 'non_striker', [0.4, 0, 8.9], 1.7);
    expect(strikerRun).not.toBeNull();
    expect(nonStrikerRun).not.toBeNull();
    expect(strikerRun!.z).toBeGreaterThan(-8.9);
    expect(nonStrikerRun!.z).toBeLessThan(8.9);

    // Ball returns toward keeper after 1.95s
    const ballReturn = sampleBallPosition(single, 2.05);
    expect(ballReturn.visible).toBe(true);

    // Boundaries do not animate running
    const four = buildDeliveryTimeline(makeBall({ boundary: 4, totalRuns: 4, runsRun: 0 }), participants, 0);
    expect(sampleRunnerPosition(four, 'striker', [-0.4, 0, -8.9], 1.7)).toBeNull();
  });

  it('advances playback clock at 1x and 0.5x rates and respects pause', () => {
    const clock: PlaybackClockState = { elapsedSec: 0, active: true, paused: false, rate: 0.5 };
    advancePlaybackClock(clock, 0.1);
    expect(clock.elapsedSec).toBeCloseTo(0.05, 5);

    clock.paused = true;
    advancePlaybackClock(clock, 0.1);
    expect(clock.elapsedSec).toBeCloseTo(0.05, 5);

    clock.paused = false;
    clock.rate = 1;
    clock.elapsedSec = DELIVERY_DURATION_SEC - 0.04;
    advancePlaybackClock(clock, 0.1);
    expect(clock.elapsedSec).toBe(DELIVERY_DURATION_SEC);
    expect(clock.active).toBe(false);
  });

  it('resolves FOUR, SIX, and WICKET celebration events only for highlight deliveries', () => {
    expect(resolveCelebrationEvent(makeBall({ isWicket: true, boundary: 4 }))).toBe('WICKET');
    expect(resolveCelebrationEvent(makeBall({ isWicket: false, boundary: 6 }))).toBe('SIX');
    expect(resolveCelebrationEvent(makeBall({ isWicket: false, boundary: 4 }))).toBe('FOUR');
    expect(resolveCelebrationEvent(makeBall({ isWicket: false, boundary: null, totalRuns: 1 }))).toBeNull();
    expect(resolveCelebrationEvent(null)).toBeNull();
  });
});

it('signals completion once per highlight and never during pause', () => {
  const clock: PlaybackClockState = { active: true, paused: true, elapsedSec: DELIVERY_DURATION_SEC - 0.04, rate: 0.5 };
  expect(advancePlaybackClock(clock, 0.1)).toBe(false);
  clock.paused = false;
  expect(advancePlaybackClock(clock, 0.1)).toBe(true);
  expect(advancePlaybackClock(clock, 0.1)).toBe(false);
});
