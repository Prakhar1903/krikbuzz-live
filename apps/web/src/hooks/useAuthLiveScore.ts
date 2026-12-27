import { useEffect, useRef, useState } from 'react';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { fetchScorecard } from '../services/matches';
import { buildMatchWebSocketUrl, parseWsMessage } from '../services/matchSocket';
import type { CurrentOverDelivery, PublicBall, ScorecardResponse } from '../types/liveMatch';
import { formatOversFromLegalBalls } from '../utils/scoreFormat';

export interface AuthOverBall extends CurrentOverDelivery {
  readonly key: string;
  readonly innings: 1 | 2;
}

export interface AuthLiveHighlight {
  readonly seq: number;
  readonly kind: 'four' | 'six' | 'wicket';
  readonly label: string;
}

export interface AuthLiveScoreState {
  readonly loading: boolean;
  readonly connected: boolean;
  readonly unavailable: boolean;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly runs: number | null;
  readonly wickets: number | null;
  readonly overs: string | null;
  readonly completedInnings: {
    readonly team: string;
    readonly runs: number;
    readonly wickets: number;
    readonly overs: string;
  } | null;
  readonly target: number | null;
  readonly recentBalls: readonly AuthOverBall[];
  readonly highlight: AuthLiveHighlight | null;
}

function buildInitialState(scorecard?: ScorecardResponse | null): AuthLiveScoreState {
  if (!scorecard?.currentInnings) {
    return {
      loading: !scorecard,
      connected: false,
      unavailable: false,
      battingTeam: scorecard?.match.teamA ?? 'India',
      bowlingTeam: scorecard?.match.teamB ?? 'Australia',
      runs: null,
      wickets: null,
      overs: null,
      completedInnings: null,
      target: null,
      recentBalls: [],
      highlight: null,
    };
  }

  const cur = scorecard.currentInnings;
  const prev = scorecard.completedInnings[0] ?? null;
  const overBalls: AuthOverBall[] =
    cur.currentOverDeliveries.length > 0
      ? cur.currentOverDeliveries.map((b, idx) => ({
          ...b,
          key: `init-${cur.inningsNumber}-${b.over}-${b.ball}-${idx}`,
          innings: cur.inningsNumber,
        }))
      : scorecard.recentDeliveries.slice(-6).map((b) => ({
          over: b.over,
          ball: b.ball,
          label: b.label,
          totalRuns: b.totalRuns,
          runsOffBat: b.runsOffBat,
          extras: b.extras,
          extrasType: b.extrasType,
          isLegal: b.isLegal,
          isWicket: b.isWicket,
          boundary: b.boundary,
          isFreeHit: b.isFreeHit,
          key: `rec-${b.seq}`,
          innings: b.innings,
        }));

  return {
    loading: false,
    connected: false,
    unavailable: false,
    battingTeam: cur.battingTeam,
    bowlingTeam: cur.bowlingTeam,
    runs: cur.runs,
    wickets: cur.wickets,
    overs: cur.overs,
    completedInnings: prev
      ? {
          team: prev.battingTeam,
          runs: prev.runs,
          wickets: prev.wickets,
          overs: prev.overs,
        }
      : null,
    target: cur.target,
    recentBalls: overBalls.slice(-6),
    highlight: null,
  };
}

export function resolveBallHighlight(ball: PublicBall): AuthLiveHighlight | null {
  if (ball.isWicket) return { seq: ball.seq, kind: 'wicket', label: 'WICKET!' };
  if (ball.boundary === 6) return { seq: ball.seq, kind: 'six', label: 'SIX!' };
  if (ball.boundary === 4) return { seq: ball.seq, kind: 'four', label: 'FOUR!' };
  return null;
}

export function useAuthLiveScore(reducedMotion: boolean): AuthLiveScoreState {
  const [state, setState] = useState<AuthLiveScoreState>(() => buildInitialState(null));
  const lastSeqRef = useRef<number>(0);
  const inningsRef = useRef<1 | 2 | null>(null);
  const cycleRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let socket: WebSocket | null = null;
    let highlightTimer: ReturnType<typeof setTimeout> | null = null;

    const clearHighlightLater = (seq: number) => {
      if (highlightTimer) clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => {
        if (!active) return;
        setState((prev) => (prev.highlight?.seq === seq ? { ...prev, highlight: null } : prev));
      }, 2600);
    };

    const connectSocket = (sinceSeq: number) => {
      if (!active || typeof WebSocket === 'undefined') return;
      try {
        socket = new WebSocket(buildMatchWebSocketUrl(DEMO_MATCH_ID, sinceSeq));
      } catch {
        return;
      }

      socket.onopen = () => {
        if (!active) return;
        setState((prev) => ({ ...prev, connected: true, unavailable: false }));
      };

      socket.onmessage = (event) => {
        if (!active || typeof event.data !== 'string') return;
        const frame = parseWsMessage(event.data);
        if (!frame || frame.type !== 'ball') return;
        if (frame.seq <= lastSeqRef.current) return;

        lastSeqRef.current = frame.seq;
        const cycleChanged = cycleRef.current !== null && cycleRef.current !== frame.cycleId;
        const inningsChanged = inningsRef.current !== null && inningsRef.current !== frame.innings;
        cycleRef.current = frame.cycleId;
        inningsRef.current = frame.innings;

        const nextHighlight = reducedMotion ? null : resolveBallHighlight(frame);

        setState((prev) => {
          const prevCompleted =
            inningsChanged && prev.runs !== null && prev.wickets !== null && prev.overs
              ? {
                  team: prev.battingTeam,
                  runs: prev.runs,
                  wickets: prev.wickets,
                  overs: prev.overs,
                }
              : cycleChanged
                ? null
                : prev.completedInnings;

          const nextTarget =
            inningsChanged && prev.runs !== null
              ? prev.runs + 1
              : cycleChanged
                ? null
                : prev.target;

          const nextBatting = inningsChanged ? prev.bowlingTeam : prev.battingTeam;
          const nextBowling = inningsChanged ? prev.battingTeam : prev.bowlingTeam;
          const sameOver =
            !cycleChanged &&
            !inningsChanged &&
            prev.recentBalls.length > 0 &&
            prev.recentBalls[0]!.over === frame.over &&
            prev.recentBalls[0]!.innings === frame.innings;

          const nextBallChip: AuthOverBall = {
            over: frame.over,
            ball: frame.ball,
            label: frame.label,
            totalRuns: frame.totalRuns,
            runsOffBat: frame.runsOffBat,
            extras: frame.extras,
            extrasType: frame.extrasType,
            isLegal: frame.isLegal,
            isWicket: frame.isWicket,
            boundary: frame.boundary,
            isFreeHit: frame.isFreeHit,
            key: `ws-${frame.seq}`,
            innings: frame.innings,
          };
          const nextRecent = sameOver ? [...prev.recentBalls, nextBallChip].slice(-6) : [nextBallChip];

          return {
            loading: false,
            connected: true,
            unavailable: false,
            battingTeam: nextBatting,
            bowlingTeam: nextBowling,
            runs: frame.scoreAfter.runs,
            wickets: frame.scoreAfter.wickets,
            overs: frame.scoreAfter.overs || formatOversFromLegalBalls(frame.scoreAfter.legalBalls),
            completedInnings: prevCompleted,
            target: nextTarget,
            recentBalls: nextRecent,
            highlight: nextHighlight ?? prev.highlight,
          };
        });

        if (nextHighlight) {
          clearHighlightLater(nextHighlight.seq);
        }
      };

      socket.onerror = () => {
        if (!active) return;
        setState((prev) => ({ ...prev, connected: false }));
      };

      socket.onclose = () => {
        if (!active) return;
        setState((prev) => ({ ...prev, connected: false }));
      };
    };

    void fetchScorecard(DEMO_MATCH_ID, controller.signal)
      .then((scorecard) => {
        if (!active) return;
        const latest = scorecard.match.latestSeq ?? 0;
        lastSeqRef.current = latest;
        cycleRef.current = scorecard.match.cycleId ?? null;
        inningsRef.current = scorecard.currentInnings?.inningsNumber ?? null;
        setState(buildInitialState(scorecard));
        connectSocket(latest);
      })
      .catch(() => {
        if (!active) return;
        setState((prev) => ({ ...prev, loading: false, unavailable: true, connected: false }));
      });

    return () => {
      active = false;
      controller.abort();
      if (highlightTimer) clearTimeout(highlightTimer);
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
          socket.close();
        }
      }
    };
  }, [reducedMotion]);

  return state;
}
