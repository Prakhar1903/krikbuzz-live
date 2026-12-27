import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Vector3 } from 'three';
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
  onManualCamera?: () => void;
}

function Controller({ command, reducedMotion, onManualCamera }: Props) {
  const ref = useRef<OrbitControls | null>(null);
  const { camera, gl, invalidate } = useThree();
  const narrow = useThree((s) => s.size.width < 520);
  const onManualRef = useRef(onManualCamera);
  onManualRef.current = onManualCamera;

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
    const controls = new OrbitControls(camera, gl.domElement);
    controls.enableDamping = !reducedMotion;
    controls.minDistance = 5;
    controls.maxDistance = 170;
    controls.maxPolarAngle = 1.535;
    controls.screenSpacePanning = false;
    ref.current = controls;

    const handleStart = () => {
      move.current = null;
      onManualRef.current?.();
    };
    const handleChange = () => {
      controls.target.clampLength(0, 12);
      const maxRadius = 57 + Math.max(0, camera.position.y - 26) * 0.85;
      const r = Math.hypot(camera.position.x, camera.position.z);
      if (r > maxRadius) {
        camera.position.x *= maxRadius / r;
        camera.position.z *= maxRadius / r;
      }
      invalidate();
    };
    controls.addEventListener('start', handleStart);
    controls.addEventListener('change', handleChange);
    return () => {
      controls.removeEventListener('start', handleStart);
      controls.removeEventListener('change', handleChange);
      controls.dispose();
      ref.current = null;
    };
  }, [camera, gl, invalidate, reducedMotion]);

  useLayoutEffect(() => {
    const controls = ref.current;
    if (!controls) return;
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
    const m = move.current;
    const controls = ref.current;
    if (!controls) return;
    if (!m) {
      if (controls.enableDamping) controls.update();
      return;
    }
    m.elapsed += Math.min(0.35, delta);
    const t = m.duration ? Math.min(1, m.elapsed / m.duration) : 1;
    const eased = t * t * (3 - 2 * t);
    camera.position.lerpVectors(m.from, m.to, eased);
    // Arc above the pitch when crossing between opposite ends.
    if (m.from.x * m.to.x + m.from.z * m.to.z < 0)
      camera.position.y += 14 * Math.sin(Math.PI * eased);
    controls.target.lerpVectors(m.start, m.target, eased);
    controls.update();
    if (t === 1) move.current = null;
    else invalidate();
  });

  return null;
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
    slow.current = delta > 0.04 && delta < 0.55 ? slow.current + 1 : 0;
    if (slow.current >= 3 && viewport.dpr === ratio)
      setDpr(Math.min(ratio, size.width < 520 ? 0.85 : 0.65));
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
  onComplete,
}: {
  onComplete?: (() => void) | undefined;
  playbackRef: React.MutableRefObject<PlaybackClockState>;
  activeTimelineRef: React.MutableRefObject<DeliveryTimeline | null>;
}) {
  useFrame((_, delta) => {
    if (!activeTimelineRef.current) return;
    if (advancePlaybackClock(playbackRef.current, delta)) onComplete?.();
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
  onReplayComplete: () => void;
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
  const wake = useRef<(() => void) | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    if (!container.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setInView(entry.isIntersecting);
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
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

  useLayoutEffect(() => {
    playbackRef.current.paused = replayBall ? replayPaused : false;
    playbackRef.current.rate = replayBall ? replayRate : 1;
  }, [replayBall, replayPaused, replayRate]);

  useLayoutEffect(() => {
    if (props.reducedMotion) {
      lastReplayKeyRef.current = null;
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
      lastReplayKeyRef.current = null;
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

  // DeliveryActionLayer and the camera controls request subsequent frames only
  // while moving. Ref-only playback changes need an explicit first frame.
  useEffect(() => {
    if (!hidden && inView) wake.current?.();
  }, [
    hidden,
    inView,
    animateSeq,
    replayBall,
    replayNonce,
    replayPaused,
    replayRate,
    props.reducedMotion,
  ]);

  return (
    <div ref={container} className="h-full w-full">
      <Canvas
        frameloop={hidden || !inView ? 'never' : 'demand'}
        dpr={pixelRatio}
        flat
        camera={{ position: [30, 61, 67], fov: 53, near: 0.1, far: 500 }}
        gl={{ antialias: false }}
        onCreated={({ gl, invalidate }) => {
          wake.current = invalidate;
          gl.domElement.addEventListener('webglcontextlost', onLost, { once: true });
        }}
      >
        <TimelineDriver
          onComplete={replayBall ? props.onReplayComplete : undefined}
          playbackRef={playbackRef}
          activeTimelineRef={activeTimelineRef}
        />
        <color attach="background" args={['#03091e']} />
        <ambientLight intensity={celebration && !props.reducedMotion ? 1.18 : 0.95} />
        <directionalLight
          position={[12, 26, 15]}
          intensity={celebration && !props.reducedMotion ? 2.25 : 1.8}
          color={celebration === 'WICKET' && !props.reducedMotion ? '#ffd4dc' : '#e6f5ff'}
        />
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
    </div>
  );
}
