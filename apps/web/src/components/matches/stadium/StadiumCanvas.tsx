import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Vector3 } from 'three';
import type { ComponentRef } from 'react';
import { PRESET_CAMERAS, type CameraCommand } from '../../../utils/stadiumPresets';
import { Stadium } from './Stadium';
import { Floodlights } from './Floodlights';
import { LiveScoreboard } from './LiveScoreboard';
import { useStadiumPerformance } from './useStadiumPerformance';
import type { StadiumLiveState } from './useStadiumLiveState';
import type { FieldParticipant } from './fieldPositions';
import type { PublicBall } from '../../../types/liveMatch';
import {
  advancePlaybackClock,
  buildDeliveryTimeline,
  type CelebrationEvent,
  type DeliveryTimeline,
  type PlaybackClockState,
} from './deliveryAction';
import { PlayersLayer } from './PlayersLayer';
import { DeliveryActionLayer } from './DeliveryActionLayer';

interface Props {
  command: CameraCommand;
  reducedMotion: boolean;
}

function Controller({ command, reducedMotion }: Props) {
  const ref = useRef<ComponentRef<typeof OrbitControls>>(null);
  const { camera, invalidate } = useThree();
  const narrow = useThree((s) => s.size.width < 520);
  const move = useRef<{
    from: Vector3;
    to: Vector3;
    start: Vector3;
    target: Vector3;
    elapsed: number;
    duration: number;
  } | null>(null);
  const opened = useRef(false);
  useLayoutEffect(() => {
    const controls = ref.current!;
    const preset = PRESET_CAMERAS[command.preset];
    const reset = command.action === 'preset';
    const target = reset ? new Vector3(0, preset.focus, 0) : controls.target.clone();
    const to = reset
      ? new Vector3(...preset.position)
      : camera.position
          .clone()
          .sub(target)
          .multiplyScalar(command.action === 'in' ? 0.76 : 1.32)
          .add(target);
    if (reset && narrow && command.preset === 'broadcast') {
      target.y = 10;
      to.x = 0;
    }
    move.current = {
      from: camera.position.clone(),
      to,
      start: controls.target.clone(),
      target,
      elapsed: 0,
      duration: reducedMotion ? 0 : opened.current ? (reset ? 0.85 : 0.28) : 1.9,
    };
    opened.current = true;
    invalidate();
  }, [camera, command, invalidate, reducedMotion, narrow]);
  useFrame((_, delta) => {
    const m = move.current,
      controls = ref.current;
    if (!m || !controls) return;
    m.elapsed += Math.min(0.35, delta);
    const t = m.duration ? Math.min(1, m.elapsed / m.duration) : 1;
    const eased = t * t * (3 - 2 * t);
    camera.position.lerpVectors(m.from, m.to, eased);
    // Arc above the pitch when crossing between opposite ends.
    if (m.from.x * m.to.x + m.from.z * m.to.z < 0) camera.position.y += 14 * Math.sin(Math.PI * eased);
    controls.target.lerpVectors(m.start, m.target, eased);
    controls.update();
    if (t === 1) move.current = null;
    else invalidate();
  });
  return (
    <OrbitControls
      ref={ref}
      enableDamping={!reducedMotion}
      minDistance={5}
      maxDistance={170}
      onStart={() => {
        move.current = null;
      }}
      maxPolarAngle={1.535}
      screenSpacePanning={false}
      onChange={() => {
        const controls = ref.current;
        if (!controls) return;
        controls.target.clampLength(0, 12);
        // Keep low cameras inside the bowl while allowing high aerial shots.
        const maxRadius = 57 + Math.max(0, camera.position.y - 26) * 0.85;
        const r = Math.hypot(camera.position.x, camera.position.z);
        if (r > maxRadius) {
          camera.position.x *= maxRadius / r;
          camera.position.z *= maxRadius / r;
        }
      }}
    />
  );
}

// Ignore idle time between demand frames. Reduce resolution during movement
// only after consecutive slow frames, then restore the sharp stationary view.
function MotionResolution({ ratio }: { ratio: number }) {
  const setDpr = useThree((s) => s.setDpr);
  const slow = useRef(0);
  const restore = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    setDpr(ratio);
    slow.current = 0;
    return () => clearTimeout(restore.current);
  }, [ratio, setDpr]);
  useFrame(({ viewport, size }, delta) => {
    if (size.width < 520) return;
    slow.current = delta > 0.04 && delta < 0.55 ? slow.current + 1 : 0;
    if (slow.current >= 3 && viewport.dpr === ratio) setDpr(Math.min(ratio, 0.65));
    if (viewport.dpr < ratio) {
      clearTimeout(restore.current);
      restore.current = setTimeout(() => {
        slow.current = 0;
        setDpr(ratio);
      }, 450);
    }
  });
  return null;
}

function TimelineDriver({
  playbackRef,
  activeTimelineRef,
}: {
  playbackRef: React.MutableRefObject<PlaybackClockState>;
  activeTimelineRef: React.MutableRefObject<DeliveryTimeline | null>;
}) {
  useFrame((_, delta) => {
    if (!activeTimelineRef.current) return;
    advancePlaybackClock(playbackRef.current, delta);
  });
  return null;
}

export function StadiumCanvas({
  live,
  display,
  animateSeq,
  replayBall = null,
  replayNonce = 0,
  replayPaused = false,
  replayRate = 1,
  celebration = null,
  onLost,
  participants,
  showPlayers,
  showLabels,
  selectedId,
  onSelect,
  ...props
}: Props & {
  live: StadiumLiveState;
  display: StadiumLiveState;
  animateSeq: number | null;
  replayBall?: PublicBall | null;
  replayNonce?: number;
  replayPaused?: boolean;
  replayRate?: 0.5 | 1;
  celebration?: CelebrationEvent | null;
  onLost: () => void;
  participants: readonly FieldParticipant[];
  showPlayers: boolean;
  showLabels: boolean;
  selectedId: string | null;
  onSelect: (p: FieldParticipant) => void;
}) {
  const { pixelRatio } = useStadiumPerformance();
  const [hidden, setHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  const animatePlayers = showPlayers && !props.reducedMotion && !hidden;
  const activeTimelineRef = useRef<DeliveryTimeline | null>(null);
  const bowlerHandWorldPosRef = useRef<[number, number, number] | null>(null);
  const playbackRef = useRef<PlaybackClockState>({
    elapsedSec: 0,
    active: false,
    paused: false,
    rate: 1,
  });
  const lastAnimatedSeqRef = useRef<number | null>(null);
  const lastReplayKeyRef = useRef<string | null>(null);

  useEffect(() => {
    playbackRef.current.paused = replayBall ? replayPaused : false;
    playbackRef.current.rate = replayBall ? replayRate : 1;
  }, [replayBall, replayPaused, replayRate]);

  useEffect(() => {
    if (props.reducedMotion) {
      activeTimelineRef.current = null;
      bowlerHandWorldPosRef.current = null;
      playbackRef.current.active = false;
      return;
    }

    if (replayBall) {
      const key = `${replayBall.seq}:${replayNonce}`;
      if (lastReplayKeyRef.current !== key) {
        lastReplayKeyRef.current = key;
        activeTimelineRef.current = buildDeliveryTimeline(replayBall, participants, 0);
        playbackRef.current = {
          elapsedSec: 0,
          active: true,
          paused: replayPaused,
          rate: replayRate,
        };
      }
      return;
    }

    if (lastReplayKeyRef.current !== null) {
      lastReplayKeyRef.current = null;
      activeTimelineRef.current = null;
      playbackRef.current.active = false;
      bowlerHandWorldPosRef.current = null;
      lastAnimatedSeqRef.current = animateSeq;
    }
    if (!live.lastBall || animateSeq !== live.lastBall.seq) {
      activeTimelineRef.current = null;
      bowlerHandWorldPosRef.current = null;
      playbackRef.current.active = false;
      return;
    }
    if (lastAnimatedSeqRef.current === live.lastBall.seq) return;
    lastAnimatedSeqRef.current = live.lastBall.seq;
    activeTimelineRef.current = buildDeliveryTimeline(live.lastBall, participants, 0);
    playbackRef.current = {
      elapsedSec: 0,
      active: true,
      paused: false,
      rate: 1,
    };
  }, [
    live.lastBall,
    animateSeq,
    replayBall,
    replayNonce,
    replayPaused,
    replayRate,
    participants,
    props.reducedMotion,
  ]);

  return (
    <Canvas
      frameloop={
        hidden
          ? 'never'
          : animatePlayers || (replayBall && !replayPaused && !props.reducedMotion)
            ? 'always'
            : 'demand'
      }
      dpr={pixelRatio}
      flat
      camera={{ position: [30, 61, 67], fov: 53, near: 0.1, far: 500 }}
      gl={{ antialias: false }}
      onCreated={({ gl }) => gl.domElement.addEventListener('webglcontextlost', onLost, { once: true })}
    >
      <TimelineDriver playbackRef={playbackRef} activeTimelineRef={activeTimelineRef} />
      <color attach="background" args={['#03091e']} />
      <ambientLight intensity={0.95} />
      <directionalLight position={[12, 26, 15]} intensity={1.8} color="#e6f5ff" />
      <directionalLight position={[-32, 18, -18]} intensity={0.65} color="#9bbdff" />
      <Stadium />
      <Floodlights />
      <LiveScoreboard live={display} celebration={celebration} />
      {showPlayers && (
        <PlayersLayer
          participants={participants}
          reducedMotion={props.reducedMotion}
          showLabels={showLabels}
          selectedId={selectedId}
          onSelect={onSelect}
          activeTimelineRef={activeTimelineRef}
          playbackRef={playbackRef}
          bowlerHandWorldPosRef={bowlerHandWorldPosRef}
        />
      )}
      <DeliveryActionLayer
        lastBall={replayBall ?? live.lastBall}
        participants={participants}
        reducedMotion={props.reducedMotion}
        activeTimelineRef={activeTimelineRef}
        playbackRef={playbackRef}
        bowlerHandWorldPosRef={bowlerHandWorldPosRef}
      />
      <MotionResolution ratio={pixelRatio} />
      <Controller {...props} />
    </Canvas>
  );
}
