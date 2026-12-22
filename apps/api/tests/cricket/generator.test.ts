import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  BOUNDARY_RADIUS_METRES,
  createInitialMatchState,
  createSeededRng,
  generateDeliveryOutcome,
  generateSimulatedTracking,
  restoreRng,
} from '../../src/modules/cricket/index.js';

describe('Deterministic PRNG, delivery generator, and simulated tracking', () => {
  it('produces identical sequences for the same seed and supports state save/restore', () => {
    const a = createSeededRng(42);
    const b = createSeededRng(42);
    const c = createSeededRng(99);

    const seqA = [a.next(), a.next(), a.next()];
    const saved = a.getState();
    const seqB = [b.next(), b.next(), b.next()];
    const seqC = [c.next(), c.next(), c.next()];

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);

    const restored = restoreRng(saved);
    expect([a.next(), a.next()]).toEqual([restored.next(), restored.next()]);
  });

  it('never generates wickets on a free hit and caps consecutive illegal deliveries', () => {
    const rng = createSeededRng(12345);
    const nbState = applyDelivery(createInitialMatchState(), {
      kind: 'no_ball',
      runsOffBat: 0,
      penaltyRuns: 1,
      runsRun: 0,
      boundary: null,
      wicket: null,
    }).state;

    for (let i = 0; i < 400; i += 1) {
      const outcome = generateDeliveryOutcome(nbState, rng);
      expect(outcome.kind).not.toBe('wicket');
    }

    for (let i = 0; i < 200; i += 1) {
      const outcome = generateDeliveryOutcome(nbState, rng, undefined, {
        consecutiveIllegalDeliveries: 3,
      });
      expect(outcome.kind).not.toBe('wide');
      expect(outcome.kind).not.toBe('no_ball');
    }
  });

  it('produces consistent simulated tracking values within documented ranges', () => {
    const rng = createSeededRng(7);

    const sixTrack = generateSimulatedTracking(
      { kind: 'legal_runs', runsOffBat: 6, penaltyRuns: 0, runsRun: 0, boundary: 6, wicket: null },
      'right_arm_fast',
      rng,
    );
    expect(sixTrack.distance).toBeGreaterThan(BOUNDARY_RADIUS_METRES);
    expect(sixTrack.speedKmh).toBeGreaterThanOrEqual(134);
    expect(sixTrack.speedKmh).toBeLessThanOrEqual(152);
    expect(sixTrack.shotAngle).toBeGreaterThanOrEqual(0);
    expect(sixTrack.shotAngle).toBeLessThan(360);

    const wideTrack = generateSimulatedTracking(
      { kind: 'wide', runsOffBat: 0, penaltyRuns: 1, runsRun: 0, boundary: null, wicket: null },
      'off_spin',
      rng,
    );
    expect(wideTrack.shotAngle).toBeNull();
    expect(wideTrack.distance).toBeNull();
    expect(wideTrack.shotType).toBeNull();
    expect(wideTrack.speedKmh).toBeGreaterThanOrEqual(82);
    expect(wideTrack.speedKmh).toBeLessThanOrEqual(96);

    const bowledTrack = generateSimulatedTracking(
      {
        kind: 'wicket',
        runsOffBat: 0,
        penaltyRuns: 0,
        runsRun: 0,
        boundary: null,
        wicket: { type: 'bowled' },
      },
      'leg_spin',
      rng,
    );
    expect(bowledTrack.shotType).toBeNull();
    expect(bowledTrack.distance).toBeNull();
    expect(bowledTrack.speedKmh).toBeGreaterThanOrEqual(78);
    expect(bowledTrack.speedKmh).toBeLessThanOrEqual(92);
  });
});
