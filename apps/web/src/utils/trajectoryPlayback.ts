export type TrajectoryPlaybackStatus = 'idle' | 'playing' | 'paused' | 'complete';

export interface AnimationFrameDriver {
  request: (callback: (time: number) => void) => number;
  cancel: (handle: number) => void;
}

export interface TrajectoryPlaybackOptions {
  readonly driver: AnimationFrameDriver;
  readonly onProgress: (progress: number) => void;
  readonly onStatus: (status: TrajectoryPlaybackStatus) => void;
  readonly onSlowFrames: () => void;
  readonly durationMs?: number;
}

export interface TrajectoryPlaybackController {
  readonly getProgress: () => number;
  readonly getStatus: () => TrajectoryPlaybackStatus;
  readonly start: (rate?: 1 | 0.5) => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly reset: () => void;
  readonly dispose: () => void;
}

const SLOW_FRAME_THRESHOLD_MS = 180;
const SLOW_FRAME_COUNT_LIMIT = 3;
const STARTUP_FRAME_TIMEOUT_MS = 800;

export function createTrajectoryPlayback({
  driver,
  onProgress,
  onStatus,
  onSlowFrames,
  durationMs = 1700,
}: TrajectoryPlaybackOptions): TrajectoryPlaybackController {
  let playbackDuration = durationMs;
  let frameHandle: number | null = null;
  let generation = 0;
  let progress = 0;
  let startedAt: number | null = null;
  let previousFrameAt: number | null = null;
  let slowFrameCount = 0;
  let status: TrajectoryPlaybackStatus = 'idle';
  let disposed = false;
  let startupWatchdog: ReturnType<typeof setTimeout> | null = null;

  function clearStartupWatchdog() {
    if (startupWatchdog !== null) {
      clearTimeout(startupWatchdog);
      startupWatchdog = null;
    }
  }

  function cancelFrame() {
    if (frameHandle !== null) {
      driver.cancel(frameHandle);
      frameHandle = null;
    }
  }

  function begin(fromProgress: number) {
    if (disposed) return;
    cancelFrame();
    clearStartupWatchdog();
    generation += 1;
    const run = generation;
    progress = Math.max(0, Math.min(1, fromProgress));
    startedAt = null;
    previousFrameAt = null;
    slowFrameCount = 0;
    status = 'playing';
    onStatus(status);
    startupWatchdog = setTimeout(() => {
      startupWatchdog = null;
      if (disposed || run !== generation || status !== 'playing' || progress > fromProgress) return;
      cancelFrame();
      generation += 1;
      status = 'paused';
      onStatus(status);
      onSlowFrames();
    }, STARTUP_FRAME_TIMEOUT_MS);

    const tick = (time: number) => {
      if (disposed || run !== generation || status !== 'playing') return;
      if (previousFrameAt !== null) {
        const frameGap = time - previousFrameAt;
        slowFrameCount = frameGap > SLOW_FRAME_THRESHOLD_MS ? slowFrameCount + 1 : 0;
        if (slowFrameCount >= SLOW_FRAME_COUNT_LIMIT) {
          frameHandle = null;
          status = 'paused';
          onStatus(status);
          onSlowFrames();
          return;
        }
      }
      previousFrameAt = time;
      if (startedAt === null) startedAt = time - progress * playbackDuration;
      progress = Math.max(0, Math.min(1, (time - startedAt) / playbackDuration));
      onProgress(progress);
      if (progress > fromProgress) clearStartupWatchdog();

      if (progress >= 1) {
        frameHandle = null;
        status = 'complete';
        onStatus(status);
        return;
      }
      frameHandle = driver.request(tick);
    };

    frameHandle = driver.request(tick);
  }

  return {
    getProgress: () => progress,
    getStatus: () => status,
    start(rate = 1) {
      playbackDuration = durationMs / rate;
      begin(0);
    },
    pause: () => {
      if (status !== 'playing') return;
      cancelFrame();
      clearStartupWatchdog();
      generation += 1;
      status = 'paused';
      startedAt = null;
      previousFrameAt = null;
      onStatus(status);
    },
    resume: () => {
      if (status === 'paused') begin(progress);
    },
    reset: () => {
      if (disposed) return;
      cancelFrame();
      clearStartupWatchdog();
      generation += 1;
      progress = 0;
      startedAt = null;
      previousFrameAt = null;
      status = 'idle';
      onProgress(0);
      onStatus(status);
    },
    dispose: () => {
      cancelFrame();
      clearStartupWatchdog();
      generation += 1;
      disposed = true;
      status = 'idle';
    },
  };
}

// Let the browser interpolate the projected path independently of JS frame delivery.
export function createNativePlayback(
  animation: Animation,
  onStatus: (status: TrajectoryPlaybackStatus) => void,
): TrajectoryPlaybackController {
  let status: TrajectoryPlaybackStatus = 'idle';
  let disposed = false;
  const update = (next: TrajectoryPlaybackStatus) => {
    status = next;
    onStatus(next);
  };
  animation.onfinish = () => {
    if (!disposed && animation.playState === 'finished') update('complete');
  };
  return {
    getStatus: () => status,
    getProgress: () => animation.effect?.getComputedTiming().progress ?? 0,
    start(rate = 1) {
      if (disposed) return;
      animation.playbackRate = rate;
      animation.currentTime = 0;
      animation.play();
      update('playing');
    },
    pause() {
      if (disposed || status !== 'playing') return;
      animation.pause();
      update('paused');
    },
    resume() {
      if (disposed || status !== 'paused') return;
      animation.play();
      update('playing');
    },
    reset() {
      if (disposed) return;
      animation.cancel();
      update('idle');
    },
    dispose() {
      disposed = true;
      animation.onfinish = null;
      animation.cancel();
    },
  };
}
