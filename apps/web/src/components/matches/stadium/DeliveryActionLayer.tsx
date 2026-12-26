import { memo, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  BoxGeometry,
  CircleGeometry,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RingGeometry,
  SphereGeometry,
  type Group,
  type Mesh,
} from 'three';
import type { PublicBall } from '../../../types/liveMatch';
import type { FieldParticipant } from './fieldPositions';
import {
  buildDeliveryTimeline,
  DELIVERY_DURATION_SEC,
  sampleBallPosition,
  type DeliveryTimeline,
  type PlaybackClockState,
} from './deliveryAction';

const BALL_GEO = new SphereGeometry(0.085, 12, 10);
const BALL_MAT = new MeshLambertMaterial({ color: '#b91c1c' });
const BALL_SHADOW_GEO = new CircleGeometry(0.18, 12);
const BALL_SHADOW_MAT = new MeshBasicMaterial({ color: '#030712', transparent: true, opacity: 0.35 });
const BAIL_GEO = new BoxGeometry(0.11, 0.025, 0.025);
const BAIL_MAT = new MeshLambertMaterial({ color: '#f8fafc' });
const MARKER_GEO = new SphereGeometry(0.22, 10, 8);
const MARKER_MAT_FOUR = new MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.75 });
const MARKER_MAT_SIX = new MeshBasicMaterial({ color: '#c6fa48', transparent: true, opacity: 0.85 });
const MARKER_MAT_WICKET = new MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.85 });
const CROWD_RING_GEO = new RingGeometry(63.2, 65.2, 96);
const CROWD_RING_MAT = new MeshBasicMaterial({ color: '#c6fa48', transparent: true, opacity: 0 });

export interface DeliveryActionLayerProps {
  readonly lastBall: PublicBall | null;
  readonly participants: readonly FieldParticipant[];
  readonly reducedMotion: boolean;
  readonly activeTimelineRef: React.MutableRefObject<DeliveryTimeline | null>;
  readonly playbackRef: React.MutableRefObject<PlaybackClockState>;
  readonly bowlerHandWorldPosRef: React.MutableRefObject<[number, number, number] | null>;
}

export const DeliveryActionLayer = memo(function DeliveryActionLayer({
  lastBall,
  participants,
  reducedMotion,
  activeTimelineRef,
  playbackRef,
  bowlerHandWorldPosRef,
}: DeliveryActionLayerProps) {
  const { invalidate } = useThree();
  const ballRef = useRef<Mesh>(null);
  const ballShadowRef = useRef<Mesh>(null);
  const bailsRef = useRef<Group>(null);
  const crowdRingRef = useRef<Mesh>(null);

  const staticMarker = useMemo(() => {
    if (!lastBall || (!lastBall.isWicket && lastBall.boundary === null)) return null;
    const tl = buildDeliveryTimeline(lastBall, participants, 0);
    const mat = tl.isWicket ? MARKER_MAT_WICKET : tl.isSix ? MARKER_MAT_SIX : MARKER_MAT_FOUR;
    return { pos: tl.outcomePos, mat };
  }, [lastBall, participants]);

  useFrame(() => {
    const tl = activeTimelineRef.current;
    const pb = playbackRef.current;
    if (!tl || !pb.active || reducedMotion) {
      if (ballRef.current) ballRef.current.visible = false;
      if (ballShadowRef.current) ballShadowRef.current.visible = false;
      if (bailsRef.current) bailsRef.current.visible = false;
      if (crowdRingRef.current) crowdRingRef.current.visible = false;
      return;
    }

    const elapsed = pb.elapsedSec;
    if (elapsed < 0 || elapsed > DELIVERY_DURATION_SEC) {
      if (ballRef.current) ballRef.current.visible = false;
      if (ballShadowRef.current) ballShadowRef.current.visible = false;
      if (bailsRef.current) bailsRef.current.visible = false;
      if (crowdRingRef.current) crowdRingRef.current.visible = false;
      return;
    }
    if (!pb.paused) invalidate();

    if (elapsed < 0.65 && bowlerHandWorldPosRef.current) {
      const [hx, hy, hz] = bowlerHandWorldPosRef.current;
      if (ballRef.current) {
        ballRef.current.visible = true;
        ballRef.current.position.set(hx, hy, hz);
      }
      if (ballShadowRef.current) {
        ballShadowRef.current.visible = true;
        ballShadowRef.current.position.set(hx, 0.032, hz);
      }
    } else {
      const sample = sampleBallPosition(tl, elapsed);
      if (ballRef.current) {
        ballRef.current.visible = sample.visible;
        if (sample.visible) {
          ballRef.current.position.set(sample.pos[0], sample.pos[1], sample.pos[2]);
        }
      }
      if (ballShadowRef.current) {
        ballShadowRef.current.visible = sample.visible;
        if (sample.visible) {
          ballShadowRef.current.position.set(sample.pos[0], 0.032, sample.pos[2]);
          const scale = Math.max(0.45, 1.15 - sample.pos[1] * 0.08);
          ballShadowRef.current.scale.set(scale, scale, 1);
        }
      }
    }

    if (bailsRef.current) {
      const showBails = tl.isWicket && !tl.isCaught && elapsed >= tl.contactAtSec && elapsed <= DELIVERY_DURATION_SEC;
      bailsRef.current.visible = showBails;
      if (showBails) {
        const bt = (elapsed - tl.contactAtSec) / Math.max(0.1, DELIVERY_DURATION_SEC - tl.contactAtSec);
        bailsRef.current.position.set(0, 0.72 + Math.sin(bt * Math.PI) * 0.85, -10.1 - bt * 0.9);
        bailsRef.current.rotation.set(bt * 5, bt * 3, 0);
      }
    }

    if (crowdRingRef.current) {
      const isHighlight = tl.isWicket || tl.isSix || tl.isFour;
      const showRing = isHighlight && elapsed >= tl.contactAtSec && elapsed <= DELIVERY_DURATION_SEC;
      crowdRingRef.current.visible = showRing;
      if (showRing) {
        const ct = (elapsed - tl.contactAtSec) / Math.max(0.1, DELIVERY_DURATION_SEC - tl.contactAtSec);
        CROWD_RING_MAT.color.set(tl.isWicket ? '#ef4444' : tl.isSix ? '#c6fa48' : '#38bdf8');
        CROWD_RING_MAT.opacity = Math.sin(ct * Math.PI) * 0.45;
      }
    }
  });

  return (
    <group name="delivery-action">
      <mesh
        ref={crowdRingRef}
        geometry={CROWD_RING_GEO}
        material={CROWD_RING_MAT}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 1.5, 0]}
        scale={[1.09, 1, 1]}
        visible={false}
      />
      <mesh ref={ballRef} geometry={BALL_GEO} material={BALL_MAT} visible={false} />
      <mesh
        ref={ballShadowRef}
        geometry={BALL_SHADOW_GEO}
        material={BALL_SHADOW_MAT}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      />
      <group ref={bailsRef} visible={false}>
        <mesh geometry={BAIL_GEO} material={BAIL_MAT} position={[-0.06, 0, 0]} />
        <mesh geometry={BAIL_GEO} material={BAIL_MAT} position={[0.06, 0, 0]} />
      </group>
      {staticMarker && (
        <mesh
          geometry={MARKER_GEO}
          material={staticMarker.mat}
          position={[staticMarker.pos[0], Math.max(0.22, staticMarker.pos[1]), staticMarker.pos[2]]}
        />
      )}
    </group>
  );
});
