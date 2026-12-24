import { useEffect, useRef, useState } from 'react';
import type { LiveMatchState } from '../utils/liveMatchReducer';
import {
  advanceLiveMoment,
  createMomentExpiry,
  type LiveDeliveryMoment,
  type LiveMomentTracker,
} from '../utils/liveDeliveryMoment';

export function useLiveDeliveryMoment(
  matchId: string,
  state: LiveMatchState,
): LiveDeliveryMoment | null {
  const [moment, setMoment] = useState<LiveDeliveryMoment | null>(null);
  const trackerRef = useRef<LiveMomentTracker | null>(null);
  const displayedIdRef = useRef<string | null>(null);
  const expiryRef = useRef<ReturnType<typeof createMomentExpiry> | null>(null);

  if (expiryRef.current === null) {
    expiryRef.current = createMomentExpiry(() => {
      if (trackerRef.current) {
        trackerRef.current = { ...trackerRef.current, moment: null };
      }
      displayedIdRef.current = null;
      setMoment(null);
    });
  }

  useEffect(() => {
    const next = advanceLiveMoment(trackerRef.current, {
      initialized: state.initialized,
      cursorEpoch: state.cursorEpoch,
      lastAppliedSeq: state.lastAppliedSeq,
      lastAnimatedSeq: state.lastAnimatedSeq,
      matchId,
      activeCycleId: state.activeCycleId,
      activeInnings:
        state.liveOverlay?.innings ?? state.scorecard?.currentInnings?.inningsNumber ?? null,
      feedDeliveries: state.feedDeliveries,
      visible: typeof document === 'undefined' || document.visibilityState === 'visible',
    });
    trackerRef.current = next;

    if (next.moment?.id === displayedIdRef.current) return;
    displayedIdRef.current = next.moment?.id ?? null;
    if (next.moment) {
      setMoment(next.moment);
      expiryRef.current?.schedule();
    } else {
      expiryRef.current?.cancel();
      setMoment(null);
    }
  }, [
    matchId,
    state.activeCycleId,
    state.cursorEpoch,
    state.feedDeliveries,
    state.initialized,
    state.lastAnimatedSeq,
    state.lastAppliedSeq,
    state.liveOverlay?.innings,
    state.scorecard?.currentInnings?.inningsNumber,
  ]);

  useEffect(() => () => expiryRef.current?.dispose(), []);

  return moment;
}
