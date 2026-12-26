import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { resolveCelebrationEvent, type CelebrationEvent } from './stadium/deliveryAction';
import { computeFieldParticipants, type FieldParticipant } from './stadium/fieldPositions';
import { ScoreboardOverlay } from './stadium/ScoreboardOverlay';
import { StadiumCanvas } from './stadium/StadiumCanvas';
import { StadiumControls } from './stadium/StadiumControls';
import { getStadiumLiveState } from './stadium/useStadiumLiveState';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import type { ConnectionStatus, PublicBall, ScorecardResponse } from '../../types/liveMatch';
import type { CameraCommand } from '../../utils/stadiumPresets';

class SceneBoundary extends Component<{ children: ReactNode; onLost: () => void }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onLost();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function StadiumView(props: {
  matchId: string;
  cycleId: string | null;
  liveDeliveries: readonly PublicBall[];
  lastAnimatedSeq: number | null;
  scorecard: ScorecardResponse;
  liveOverlay: LiveScoreOverlay | null;
  connectionStatus: ConnectionStatus;
}) {
  const reducedMotion = useReducedMotion();
  const [command, send] = useState<CameraCommand>({ preset: 'broadcast', action: 'preset' });
  const [expanded, setExpanded] = useState(false);
  const [showPlayers, setShowPlayers] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [replayBall, setReplayBall] = useState<PublicBall | null>(null);
  const [replayNonce, setReplayNonce] = useState(0);
  const [replayPaused, setReplayPaused] = useState(false);
  const [replayRate, setReplayRate] = useState<0.5 | 1>(1);
  const live = useMemo(
    () => getStadiumLiveState(props),
    [props.matchId, props.cycleId, props.liveDeliveries, props.scorecard, props.liveOverlay],
  );
  const display = replayBall
    ? {
        ...live,
        battingTeam:
          replayBall.innings === 1 ? props.scorecard.match.teamA : props.scorecard.match.teamB,
        ...replayBall.scoreAfter,
      }
    : live;
  const participants = useMemo(
    () => computeFieldParticipants(live, props.scorecard),
    [live, props.scorecard],
  );
  const [celebration, setCelebration] = useState<CelebrationEvent | null>(null);
  const celebratedSeqRef = useRef<number | null>(null);
  useEffect(() => {
    const activeBall = replayBall ?? live.lastBall;
    if (!activeBall) {
      setCelebration(null);
      return;
    }
    if (!replayBall) {
      if (props.connectionStatus !== 'live' || props.lastAnimatedSeq !== activeBall.seq) {
        return;
      }
      if (celebratedSeqRef.current === activeBall.seq) return;
      celebratedSeqRef.current = activeBall.seq;
    }
    const event = resolveCelebrationEvent(activeBall);
    if (!event) {
      setCelebration(null);
      return;
    }
    setCelebration(event);
    const timer = setTimeout(() => setCelebration(null), 2200);
    return () => clearTimeout(timer);
  }, [replayBall, replayNonce, live.lastBall, props.connectionStatus, props.lastAnimatedSeq]);
  const replayDeliveries = useMemo(
    () =>
      props.liveDeliveries
        .filter((d) => d.matchId === props.matchId && (!props.cycleId || d.cycleId === props.cycleId))
        .slice(-12)
        .reverse(),
    [props.liveDeliveries, props.matchId, props.cycleId],
  );
  const selectedPlayer = useMemo(
    () => participants.find((p) => p.id === selectedPlayerId) ?? null,
    [participants, selectedPlayerId],
  );
  const [supported, setSupported] = useState<boolean | null>(null);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    setSupported(!!gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    function change() {
      setExpanded(document.fullscreenElement === root.current);
    }
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [expanded]);
  async function toggle() {
    if (document.fullscreenElement === root.current && document.fullscreenElement)
      await document.exitFullscreen();
    else if (expanded) setExpanded(false);
    else if (root.current?.requestFullscreen)
      await root.current.requestFullscreen().catch(() => setExpanded(true));
    else setExpanded(true);
  }
  const onLost = () => setSupported(false);
  return (
    <section
      ref={root}
      aria-label="Stadium"
      className={
        'flex flex-col overflow-hidden border border-[var(--border)] bg-[#040f21] ' +
        (expanded ? 'fixed inset-0 z-[100]' : 'rounded-2xl')
      }
    >
      <div
        className={'relative min-h-0 ' + (expanded ? 'flex-1' : 'h-[360px] sm:h-[430px] lg:h-[540px]')}
      >
        {supported === null ? (
          <p role="status" className="p-5 text-white">
            Loading stadium…
          </p>
        ) : supported ? (
          <SceneBoundary onLost={onLost}>
            <StadiumCanvas
              command={command}
              reducedMotion={reducedMotion}
              live={live}
              display={display}
              onLost={onLost}
              participants={participants}
              animateSeq={props.connectionStatus === 'live' ? props.lastAnimatedSeq : null}
              replayBall={replayBall}
              replayNonce={replayNonce}
              replayPaused={replayPaused}
              replayRate={replayRate}
              celebration={celebration}
              showPlayers={showPlayers}
              showLabels={showLabels}
              selectedId={selectedPlayerId}
              onSelect={(p: FieldParticipant) =>
                setSelectedPlayerId((prev) => (prev === p.id ? null : p.id))
              }
            />
          </SceneBoundary>
        ) : (
          <div className="h-full grid place-content-center text-center text-slate-200 text-xs">
            <svg
              viewBox="0 0 300 210"
              className="w-full max-w-80"
              aria-label="Top-down cricket ground"
              role="img"
            >
              <ellipse
                cx="150"
                cy="105"
                rx="143"
                ry="95"
                stroke="#647fa3"
                strokeWidth="8"
                fill="#317745"
              />
              <ellipse cx="150" cy="105" rx="132" ry="86" stroke="white" fill="none" />
              <circle cx="150" cy="105" r="55" stroke="white" strokeDasharray="4 4" fill="none" />
              <rect x="143" y="79" width="14" height="52" fill="#dbb782" />
            </svg>
            <p>2D ground · 3D graphics unavailable</p>
          </div>
        )}
        <ScoreboardOverlay
          live={display}
          status={props.connectionStatus}
          replayBall={replayBall}
          replayRate={replayRate}
          celebration={celebration}
          reducedMotion={reducedMotion}
        />
        {selectedPlayer && (
          <div
            role="region"
            aria-label="Selected player details"
            className="absolute bottom-3 left-3 z-20 max-w-60 rounded-xl border border-white/15 bg-[#040f21]/90 px-3 py-2 text-xs text-white shadow-lg backdrop-blur"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold">
                {selectedPlayer.jerseyNumber > 0 ? `#${selectedPlayer.jerseyNumber} ` : ''}
                {selectedPlayer.name}
              </span>
              <button
                type="button"
                aria-label="Close player details"
                onClick={() => setSelectedPlayerId(null)}
                className="rounded px-1 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                ×
              </button>
            </div>
            <p className="text-[11px] text-[#c6fa48]">{selectedPlayer.positionLabel}</p>
            {selectedPlayer.stats.lines.map((line) => (
              <p key={line} className="mt-0.5 text-[11px] text-slate-200">
                {line}
              </p>
            ))}
          </div>
        )}
      </div>
      {(supported || expanded) && (
        <StadiumControls
          command={command}
          send={send}
          expanded={expanded}
          toggle={toggle}
          showPlayers={showPlayers}
          onTogglePlayers={() => setShowPlayers((v) => !v)}
          showLabels={showLabels}
          onToggleLabels={() => setShowLabels((v) => !v)}
          replayDeliveries={
            replayBall && !replayDeliveries.some((ball) => ball.seq === replayBall.seq)
              ? [...replayDeliveries, replayBall]
              : replayDeliveries
          }
          replayBall={replayBall}
          replayPaused={replayPaused}
          replayRate={replayRate}
          onStartReplay={(ball) => {
            setReplayBall(ball);
            setReplayPaused(false);
            setReplayNonce((n) => n + 1);
          }}
          onTogglePause={() => setReplayPaused((p) => !p)}
          onResetReplay={() => {
            setReplayPaused(false);
            setReplayNonce((n) => n + 1);
          }}
          onToggleRate={() => setReplayRate((r) => (r === 1 ? 0.5 : 1))}
          onReturnToLive={() => {
            setReplayBall(null);
            setReplayPaused(false);
            setReplayRate(1);
          }}
        />
      )}
    </section>
  );
}
