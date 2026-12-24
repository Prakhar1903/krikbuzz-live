import { describe, expect, it, vi } from 'vitest';
import {
  createNativePlayback,
  createTrajectoryPlayback,
  type AnimationFrameDriver,
  type TrajectoryPlaybackStatus,
} from '../src/utils/trajectoryPlayback';

function makeFrameDriver() {
  let nextId = 0;
  const callbacks = new Map<number, (time: number) => void>();
  const cancelled: number[] = [];
  const driver: AnimationFrameDriver = {
    request: (callback) => {
      const id = ++nextId;
      callbacks.set(id, callback);
      return id;
    },
    cancel: (id) => {
      cancelled.push(id);
      callbacks.delete(id);
    },
  };
  return {
    driver,
    callbacks,
    cancelled,
    step(time: number) {
      const next = callbacks.entries().next().value as [number, (time: number) => void] | undefined;
      if (!next) return;
      callbacks.delete(next[0]);
      next[1](time);
    },
  };
}

describe('trajectory animation controller', () => {
  it('replays a selected path, pauses, resumes, and cancels stale frames', () => {
    const frames = makeFrameDriver();
    const progress: number[] = [];
    const statuses: TrajectoryPlaybackStatus[] = [];
    const controller = createTrajectoryPlayback({
      driver: frames.driver,
      onProgress: (value) => progress.push(value),
      onStatus: (status) => statuses.push(status),
      onSlowFrames: () => {},
      durationMs: 1000,
    });

    controller.start();
    frames.step(0);
    frames.step(400);
    const staleFrame = frames.callbacks.values().next().value as
      ((time: number) => void) | undefined;
    controller.pause();
    staleFrame?.(700);
    expect(controller.getStatus()).toBe('paused');
    expect(controller.getProgress()).toBe(0.4);
    expect(progress.at(-1)).toBe(0.4);

    controller.resume();
    frames.step(1000);
    frames.step(1600);
    expect(controller.getStatus()).toBe('complete');
    expect(progress.at(-1)).toBe(1);
    expect(statuses).toEqual(['playing', 'paused', 'playing', 'complete']);
    expect(frames.cancelled.length).toBeGreaterThan(0);
    controller.dispose();
  });

  it('resets replay isolation to the same start point for each explicit replay', () => {
    const frames = makeFrameDriver();
    const progress: number[] = [];
    const controller = createTrajectoryPlayback({
      driver: frames.driver,
      onProgress: (value) => progress.push(value),
      onStatus: () => {},
      onSlowFrames: () => {},
      durationMs: 1000,
    });

    controller.start();
    frames.step(0);
    frames.step(1000);
    expect(controller.getStatus()).toBe('complete');
    controller.start();
    expect(controller.getProgress()).toBe(0);
    frames.step(2000);
    expect(progress.at(-1)).toBe(0);
    controller.dispose();
  });

  it('falls back after sustained slow frames and does not keep scheduling animation', () => {
    const frames = makeFrameDriver();
    const statuses: TrajectoryPlaybackStatus[] = [];
    let slowFrameFallbacks = 0;
    const controller = createTrajectoryPlayback({
      driver: frames.driver,
      onProgress: () => {},
      onStatus: (status) => statuses.push(status),
      onSlowFrames: () => {
        slowFrameFallbacks += 1;
      },
      durationMs: 1000,
    });

    controller.start();
    frames.step(0);
    frames.step(200);
    frames.step(400);
    frames.step(600);

    expect(controller.getStatus()).toBe('paused');
    expect(slowFrameFallbacks).toBe(1);
    expect(statuses.at(-1)).toBe('paused');
    expect(frames.callbacks.size).toBe(0);
    controller.dispose();
  });

  it('cancels the scheduled animation when disposed', () => {
    const frames = makeFrameDriver();
    const controller = createTrajectoryPlayback({
      driver: frames.driver,
      onProgress: () => {},
      onStatus: () => {},
      onSlowFrames: () => {},
    });

    controller.start();
    controller.dispose();
    expect(frames.callbacks.size).toBe(0);
    expect(controller.getStatus()).toBe('idle');
    controller.start();
    expect(frames.callbacks.size).toBe(0);
  });

  it('switches to the static fallback when the first animation frame never arrives', () => {
    vi.useFakeTimers();
    const frames = makeFrameDriver();
    let slowFrameFallbacks = 0;
    const controller = createTrajectoryPlayback({
      driver: frames.driver,
      onProgress: () => {},
      onStatus: () => {},
      onSlowFrames: () => {
        slowFrameFallbacks += 1;
      },
    });

    controller.start();
    vi.advanceTimersByTime(800);

    expect(controller.getStatus()).toBe('paused');
    expect(slowFrameFallbacks).toBe(1);
    expect(frames.callbacks.size).toBe(0);
    controller.dispose();
    vi.useRealTimers();
  });

  it('keeps one watchdog and detects a stalled resume after partial progress', () => {
    vi.useFakeTimers();
    const frames = makeFrameDriver();
    const fallback = vi.fn();
    const player = createTrajectoryPlayback({
      driver: frames.driver, onProgress: vi.fn(), onStatus: vi.fn(), onSlowFrames: fallback,
    });
    try {
      player.start();
      player.start();
      expect(vi.getTimerCount()).toBe(1);
      frames.step(0);
      frames.step(100);
      player.pause();
      player.resume();
      vi.advanceTimersByTime(800);
      expect(fallback).toHaveBeenCalledTimes(1);
      expect(frames.callbacks.size).toBe(0);
    } finally {
      player.dispose();
      vi.useRealTimers();
    }
  });
});

it('restarts native motion, ignores stale completion and detaches on disposal', () => {
  const animation = {
    currentTime: 500, playState: 'running', play: vi.fn(), pause: vi.fn(),
    cancel: vi.fn(), onfinish: null as (() => void) | null,
  };
  const controller = createNativePlayback(animation as unknown as Animation, vi.fn());
  controller.start();
  expect(animation.currentTime).toBe(0);
  controller.pause();
  expect(controller.getStatus()).toBe('paused');
  controller.resume();
  animation.onfinish?.();
  expect(controller.getStatus()).toBe('playing');
  animation.playState = 'finished';
  animation.onfinish?.();
  expect(controller.getStatus()).toBe('complete');
  controller.reset();
  expect(controller.getStatus()).toBe('idle');
  controller.dispose();
  expect(animation.onfinish).toBeNull();
  controller.start();
  expect(animation.play).toHaveBeenCalledTimes(2);
});

it('keeps half speed across pause and restores normal cadence on the next start', () => {
  const frames = makeFrameDriver();
  const player = createTrajectoryPlayback({
    driver: frames.driver, onProgress: vi.fn(), onStatus: vi.fn(), onSlowFrames: vi.fn(),
  });
  player.start(0.5);
  frames.step(0);
  frames.step(1700);
  expect(player.getProgress()).toBeCloseTo(0.5);
  player.pause();
  player.resume();
  frames.step(3000);
  frames.step(4700);
  expect(player.getStatus()).toBe('complete');
  player.start();
  frames.step(5000);
  frames.step(6700);
  expect(player.getStatus()).toBe('complete');
  player.dispose();
});
