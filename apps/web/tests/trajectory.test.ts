import { describe, expect, it } from 'vitest';
import type { PublicBall } from '../src/types/liveMatch';
import {
  bounceOffset,
  buildTrajectory,
  clampCamera,
  DEFAULT_TRAJECTORY_CAMERA,
  observeLiveTrajectorySequence,
  projectTrajectoryPoint,
  projectWorldPoint,
  shouldAutoPlayTrajectory,
} from '../src/utils/trajectory';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  const seq = overrides.seq ?? 1;
  return {
    id: `ball-${seq}`,
    matchId: 'demo',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    seq,
    innings: 1,
    over: 0,
    ball: 1,
    label: '0.1',
    batterId: 'bat-1',
    nonStrikerId: 'bat-2',
    bowlerId: 'bowl-1',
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
    tracking: {
      shotAngle: null,
      distance: null,
      pitchX: 0,
      pitchY: 5.2,
      speedKmh: 138,
      length: 'good',
      shotType: null,
    },
    commentary: null,
    commentaryStatus: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('trajectory geometry', () => {
  it('uses the exact stored bounce and samples the same illustrative path deterministically', () => {
    const ball = makeBall({
      tracking: {
        shotAngle: 87,
        distance: 45,
        pitchX: -0.72,
        pitchY: 8.6,
        speedKmh: 141,
        length: 'short',
        shotType: 'pull',
      },
    });
    const first = buildTrajectory(ball);
    const second = buildTrajectory(ball);

    expect(first).not.toBeNull();
    expect(first).toEqual(second);
    expect(first!.release).toEqual({ x: 0, y: 20.12, z: 1.8 });
    expect(first!.flight[0]).toEqual(first!.release);
    expect(first!.flight.at(-1)).toEqual({ x: -0.72, y: 8.6, z: 0 });
    expect(first!.landing).toEqual({ x: -0.72, y: 8.6, z: 0 });
    expect(first!.postBounce[0]).toEqual(first!.landing);
    expect(first!.postBounce.at(-1)!.y).toBeLessThan(8.6);
    expect(first!.flight.every((point) => point.z >= 0)).toBe(true);
    expect(first!.postBounce.every((point) => point.z >= 0)).toBe(true);
    expect(Object.keys(first!)).not.toContain('shot');
  });

  it('keeps negative leg-side points left and positive off-side points right through bounded orbit', () => {
    for (const azimuth of [-0.65, 0, 0.65]) {
      const camera = { ...DEFAULT_TRAJECTORY_CAMERA, azimuth };
      const leg = projectWorldPoint({ x: -0.8, y: 5, z: 0 }, camera, 760, 420);
      const off = projectWorldPoint({ x: 0.8, y: 5, z: 0 }, camera, 760, 420);

      expect(leg).not.toBeNull();
      expect(off).not.toBeNull();
      expect(leg!.x).toBeLessThan(off!.x);
    }
  });

  it('keeps verified landing coordinates independent of shot angle and distance', () => {
    const first = makeBall();
    const second = makeBall({
      tracking: {
        shotAngle: 359,
        distance: 120,
        pitchX: 0,
        pitchY: 5.2,
        speedKmh: 138,
        length: 'good',
        shotType: 'lofted',
      },
    });

    expect(buildTrajectory(first)).toEqual(buildTrajectory(second));
  });

  it('does not alter illustrative geometry based on recorded delivery speed', () => {
    const fast = makeBall({
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: -0.2,
        pitchY: 6.4,
        speedKmh: 151,
        length: 'good',
        shotType: null,
      },
    });
    const slow = makeBall({
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: -0.2,
        pitchY: 6.4,
        speedKmh: 78,
        length: 'good',
        shotType: null,
      },
    });

    expect(buildTrajectory(fast)).toEqual(buildTrajectory(slow));
  });

  it('rejects missing, non-finite, out-of-domain, and incomplete tracking without inventing a landing', () => {
    expect(buildTrajectory(makeBall({ tracking: null }))).toBeNull();
    expect(
      buildTrajectory(
        makeBall({
          tracking: {
            shotAngle: null,
            distance: null,
            pitchX: Number.NaN,
            pitchY: 5,
            speedKmh: 120,
            length: 'good',
            shotType: null,
          },
        }),
      ),
    ).toBeNull();
    expect(
      buildTrajectory(
        makeBall({
          tracking: {
            shotAngle: null,
            distance: null,
            pitchX: 1.21,
            pitchY: 5,
            speedKmh: 120,
            length: 'good',
            shotType: null,
          },
        }),
      ),
    ).toBeNull();
  });

  it('uses only delivery landing data for wides and wickets, without adding an outgoing shot', () => {
    const wide = makeBall({
      isLegal: false,
      extrasType: 'wide',
      extras: 1,
      totalRuns: 1,
    });
    const wicket = makeBall({
      isWicket: true,
      wicketType: 'bowled',
    });

    for (const ball of [wide, wicket]) {
      const geometry = buildTrajectory(ball);
      expect(geometry).not.toBeNull();
      expect(geometry!.landing).toEqual({
        x: ball.tracking!.pitchX,
        y: ball.tracking!.pitchY,
        z: 0,
      });
      expect(geometry!.postBounce.at(-1)!.y).toBeGreaterThanOrEqual(0);
      expect(Object.keys(geometry!)).toEqual(['release', 'landing', 'flight', 'postBounce']);
    }
  });

  it('clamps orbit, tilt, and zoom to a bounded camera range', () => {
    expect(clampCamera({ azimuth: 9, elevation: -3, zoom: 99 })).toEqual({
      azimuth: 0.65,
      elevation: 0.22,
      zoom: 1.3,
    });
    expect(clampCamera({ azimuth: -9, elevation: 3, zoom: 0 })).toEqual({
      azimuth: -0.65,
      elevation: 0.72,
      zoom: 0.8,
    });
  });

  it('interpolates from release through the exact landing and into the short rising segment', () => {
    const geometry = buildTrajectory(makeBall())!;

    expect(projectTrajectoryPoint(geometry, 0)).toEqual(geometry.release);
    expect(projectTrajectoryPoint(geometry, bounceOffset(geometry))).toEqual(geometry.landing);
    expect(projectTrajectoryPoint(geometry, 1)).toEqual(geometry.postBounce.at(-1));
    expect(projectTrajectoryPoint(geometry, -1)).toEqual(geometry.release);
    expect(projectTrajectoryPoint(geometry, 2)).toEqual(geometry.postBounce.at(-1));
  });
});

describe('live trajectory sequence cursor', () => {
  it('baselines existing history and ignores reconnect replay or duplicate sequences', () => {
    const baseline = observeLiveTrajectorySequence(
      { cycleId: null, seq: null, initialized: false },
      'cycle-1',
      42,
    );
    const duplicate = observeLiveTrajectorySequence(baseline.cursor, 'cycle-1', 42);
    const older = observeLiveTrajectorySequence(baseline.cursor, 'cycle-1', 39);

    expect(baseline.isNew).toBe(false);
    expect(duplicate.isNew).toBe(false);
    expect(older.isNew).toBe(false);
    expect(duplicate.cursor).toEqual(baseline.cursor);
  });

  it('accepts one newly advanced sequence and resets its cursor without autoplay on cycle changes', () => {
    const baseline = observeLiveTrajectorySequence(
      { cycleId: null, seq: null, initialized: false },
      'cycle-1',
      10,
    );
    const advanced = observeLiveTrajectorySequence(baseline.cursor, 'cycle-1', 11);
    const newCycle = observeLiveTrajectorySequence(advanced.cursor, 'cycle-2', 2);

    expect(advanced.isNew).toBe(true);
    expect(newCycle.isNew).toBe(false);
    expect(newCycle.cursor).toEqual({
      cycleId: 'cycle-2',
      seq: 2,
      initialized: true,
    });
  });

  it('requires a visible, following, motion-enabled view before live autoplay', () => {
    const ready = {
      isFollowing: true,
      isVisible: true,
      pageVisible: true,
      reducedMotion: false,
      staticView: false,
      motionAvailable: true,
      hasGeometry: true,
    };

    expect(shouldAutoPlayTrajectory(ready)).toBe(true);
    expect(shouldAutoPlayTrajectory({ ...ready, reducedMotion: true })).toBe(false);
    expect(shouldAutoPlayTrajectory({ ...ready, isVisible: false })).toBe(false);
    expect(shouldAutoPlayTrajectory({ ...ready, isFollowing: false })).toBe(false);
    expect(shouldAutoPlayTrajectory({ ...ready, pageVisible: false })).toBe(false);
    expect(shouldAutoPlayTrajectory({ ...ready, hasGeometry: false })).toBe(false);
  });
});

it('carries the rebound to the batter with more rise for shorter deliveries', () => {
  const heights = [0.45, 3, 6, 9].map((pitchY, i) => {
    const length = (['yorker', 'full', 'good', 'short'] as const)[i]!;
    const geometry = buildTrajectory(makeBall({
      tracking: { ...makeBall().tracking!, pitchY, length },
    }))!;
    const end = geometry.postBounce.at(-1)!;
    expect(end.y).toBeCloseTo(Math.min(0.6, pitchY / 2));
    expect(projectTrajectoryPoint(geometry, bounceOffset(geometry))).toEqual(geometry.landing);
    return end.z;
  });
  expect(heights[0]).toBeLessThan(0.1);
  expect(heights[3]).toBeGreaterThan(1.3);
  expect(heights.every((height, i) => !i || height > heights[i - 1]!)).toBe(true);
});
