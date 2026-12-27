import type { PublicBall } from '../types/liveMatch';

export type LiveDeliveryMomentKind = 'four' | 'six' | 'wicket' | 'milestone';

export interface LiveDeliveryMoment {
  readonly id: string;
  readonly kind: LiveDeliveryMomentKind;
  readonly ball: PublicBall;
  readonly annotation: 'no-ball' | null;
}

export interface LiveMomentTracker {
  readonly initialized: boolean;
  readonly cursorEpoch: number;
  readonly observedSeq: number;
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly innings: 1 | 2 | null;
  readonly moment: LiveDeliveryMoment | null;
  readonly rolloverPending: boolean;
}

export interface LiveMomentObservation {
  readonly initialized: boolean;
  readonly cursorEpoch: number;
  readonly lastAppliedSeq: number;
  readonly lastAnimatedSeq: number | null;
  readonly matchId: string;
  readonly activeCycleId: string | null;
  readonly activeInnings: 1 | 2 | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly visible: boolean;
}

export function classifyLiveDelivery(ball: PublicBall): Omit<LiveDeliveryMoment, 'id'> | null {
  if (ball.isWicket) {
    return { kind: 'wicket', ball, annotation: null };
  }
  const landmark = Math.floor(ball.scoreAfter.runs / 50) * 50;
  if (landmark > 0 && ball.scoreAfter.runs - ball.totalRuns < landmark) {
    return { kind:'milestone', ball, annotation:null };
  }
  if (ball.boundary === 6) {
    return {
      kind: 'six',
      ball,
      annotation: ball.extrasType === 'no_ball' ? 'no-ball' : null,
    };
  }
  if (ball.boundary === 4) {
    return { kind: 'four', ball, annotation: null };
  }
  return null;
}

function baselineTracker(observation: LiveMomentObservation, initialized: boolean): LiveMomentTracker {
  return {
    initialized,
    cursorEpoch: observation.cursorEpoch,
    observedSeq: observation.lastAppliedSeq,
    matchId: observation.matchId,
    cycleId: observation.activeCycleId,
    innings: observation.activeInnings,
    moment: null,
    rolloverPending: false,
  };
}

export function advanceLiveMoment(
  previous: LiveMomentTracker | null,
  observation: LiveMomentObservation,
): LiveMomentTracker {
  if (!previous || !previous.initialized || previous.cursorEpoch !== observation.cursorEpoch) {
    return baselineTracker(observation, observation.initialized);
  }

  const contextChanged =
    previous.matchId !== observation.matchId ||
    previous.cycleId !== observation.activeCycleId ||
    previous.innings !== observation.activeInnings;
  let moment = previous.moment;
  let rolloverPending = previous.rolloverPending;

  // Keep a live final delivery briefly while its scorecard rolls over; once
  // recovery advances beyond it, the old cycle/innings cue is stale.
  if (contextChanged && moment) {
    if (observation.lastAppliedSeq > moment.ball.seq) {
      moment = null;
      rolloverPending = false;
    } else {
      rolloverPending = true;
    }
  } else if (rolloverPending && moment && observation.lastAppliedSeq > moment.ball.seq) {
    moment = null;
    rolloverPending = false;
  }

  const liveSeq = observation.lastAnimatedSeq;
  let observedSeq = Math.max(previous.observedSeq, observation.lastAppliedSeq);
  if (liveSeq !== null && liveSeq > previous.observedSeq) {
    observedSeq = Math.max(observedSeq, liveSeq);
    const candidate = observation.feedDeliveries.find((delivery) => delivery.seq === liveSeq);
    const ball =
      observation.visible &&
      candidate &&
      candidate.matchId === observation.matchId &&
      candidate.cycleId === observation.activeCycleId
        ? candidate
        : null;
    const classified = ball ? classifyLiveDelivery(ball) : null;

    moment = classified && ball
      ? {
          ...classified,
          id: `${observation.cursorEpoch}:${ball.matchId}:${ball.cycleId}:${ball.seq}`,
        }
      : null;
    rolloverPending = false;
  }

  return {
    initialized: true,
    cursorEpoch: observation.cursorEpoch,
    observedSeq,
    matchId: observation.matchId,
    cycleId: observation.activeCycleId,
    innings: observation.activeInnings,
    moment,
    rolloverPending,
  };
}

export function createMomentExpiry(onExpire: () => void, durationMs = 950) {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  const cancel = () => {
    generation += 1;
    if (timeout !== null) {
      clearTimeout(timeout);
      timeout = null;
    }
  };

  return {
    schedule() {
      cancel();
      const scheduledGeneration = generation;
      timeout = setTimeout(() => {
        if (scheduledGeneration !== generation) return;
        timeout = null;
        onExpire();
      }, durationMs);
    },
    cancel,
    dispose: cancel,
  };
}
