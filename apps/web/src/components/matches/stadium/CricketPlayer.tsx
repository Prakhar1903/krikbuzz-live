import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CanvasTexture, SRGBColorSpace, Vector3, type Group } from 'three';
import type { FieldParticipant } from './fieldPositions';
import {
  DELIVERY_DURATION_SEC,
  sampleBowlerPose,
  sampleFielderAction,
  sampleKeeperPose,
  sampleRunnerPosition,
  sampleStrikerPose,
  type DeliveryTimeline,
  type PlaybackClockState,
} from './deliveryAction';
import { EQUIP_MATS, HAIR_MATS, KIT_MATS, PLAYER_GEOS, SKIN_TONES } from './playerAssets';

const tmpHandVec = new Vector3();

function PlayerLabelSprite({ text }: { text: string }) {
  const map = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(4, 15, 33, 0.88)';
    ctx.beginPath();
    ctx.roundRect(4, 4, 248, 48, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 29, 232);
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    return tex;
  }, [text]);

  useEffect(() => () => map.dispose(), [map]);

  return (
    <sprite position={[0, 2.08, 0]} scale={[2.6, 0.56, 1]}>
      <spriteMaterial map={map} transparent depthWrite={false} />
    </sprite>
  );
}

function hashPhase(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(h % 628) / 100;
}

export interface CricketPlayerProps {
  readonly participant: FieldParticipant;
  readonly reducedMotion: boolean;
  readonly showLabel: boolean;
  readonly isSelected: boolean;
  readonly onSelect: (participant: FieldParticipant) => void;
  readonly activeTimelineRef?: React.MutableRefObject<DeliveryTimeline | null>;
  readonly playbackRef?: React.MutableRefObject<PlaybackClockState>;
  readonly bowlerHandWorldPosRef?: React.MutableRefObject<[number, number, number] | null>;
}

export const CricketPlayer = memo(function CricketPlayer({
  participant,
  reducedMotion,
  showLabel,
  isSelected,
  onSelect,
  activeTimelineRef,
  playbackRef,
  bowlerHandWorldPosRef,
}: CricketPlayerProps) {
  const rootRef = useRef<Group>(null);
  const torsoRef = useRef<Group>(null);
  const headRef = useRef<Group>(null);
  const rightArmRef = useRef<Group>(null);
  const leftArmRef = useRef<Group>(null);
  const rightHandRef = useRef<Group>(null);
  const leftHipRef = useRef<Group>(null);
  const rightHipRef = useRef<Group>(null);
  const leftKneeRef = useRef<Group>(null);
  const rightKneeRef = useRef<Group>(null);
  const phase = useMemo(() => hashPhase(participant.id), [participant.id]);

  const skinMat = useMemo(() => SKIN_TONES[Math.floor(phase * 10) % SKIN_TONES.length]!, [phase]);
  const hairMat = useMemo(() => HAIR_MATS[Math.floor(phase * 7) % HAIR_MATS.length]!, [phase]);
  const kit = KIT_MATS[participant.kit];
  const isBatter = participant.role === 'striker' || participant.role === 'non_striker';
  const isKeeper = participant.role === 'wicketkeeper';
  const isUmpire = participant.role === 'umpire';

  useFrame(({ clock }) => {
    if (reducedMotion) return;
    const tl = activeTimelineRef?.current ?? null;
    const pb = playbackRef?.current;
    if (tl && pb && pb.active) {
      const elapsed = pb.elapsedSec;
      if (elapsed >= 0 && elapsed <= DELIVERY_DURATION_SEC) {
        if (participant.role === 'bowler') {
          const pose = sampleBowlerPose(elapsed);
          if (rootRef.current) {
            rootRef.current.position.set(
              participant.position[0],
              pose.yOffset,
              participant.position[2] - pose.zOffset,
            );
            rootRef.current.rotation.y = participant.rotationY;
          }
          if (torsoRef.current) torsoRef.current.rotation.set(pose.torsoX, pose.torsoY, 0);
          if (headRef.current) headRef.current.rotation.y = -pose.torsoY * 0.7;
          const wicketCelebrate =
            tl.isWicket && elapsed >= 1.55 ? Math.sin(((elapsed - 1.55) / 0.65) * Math.PI) : 0;
          if (rightArmRef.current)
            rightArmRef.current.rotation.set(pose.rightArmX - wicketCelebrate * 2.1, 0, 0);
          if (leftArmRef.current)
            leftArmRef.current.rotation.set(pose.leftArmX - wicketCelebrate * 2.1, 0, 0);
          if (leftHipRef.current) leftHipRef.current.rotation.x = pose.leftHipX;
          if (rightHipRef.current) rightHipRef.current.rotation.x = pose.rightHipX;
          if (leftKneeRef.current) leftKneeRef.current.rotation.x = pose.leftKneeX;
          if (rightKneeRef.current) rightKneeRef.current.rotation.x = pose.rightKneeX;
          if (bowlerHandWorldPosRef) {
            if (elapsed < 0.65 && rightHandRef.current) {
              rightHandRef.current.updateWorldMatrix(true, false);
              rightHandRef.current.getWorldPosition(tmpHandVec);
              bowlerHandWorldPosRef.current = [tmpHandVec.x, tmpHandVec.y, tmpHandVec.z];
            } else {
              bowlerHandWorldPosRef.current = null;
            }
          }
          return;
        }

        if (participant.role === 'striker' || participant.role === 'non_striker') {
          const runner = sampleRunnerPosition(tl, participant.role, participant.position, elapsed);
          if (runner) {
            if (rootRef.current) {
              rootRef.current.position.set(runner.x, runner.y, runner.z);
              rootRef.current.rotation.y = runner.rotationY;
            }
            if (torsoRef.current) torsoRef.current.rotation.set(0.18, 0, 0);
            if (rightArmRef.current) rightArmRef.current.rotation.set(runner.rightArmX, 0, 0);
            if (leftArmRef.current) leftArmRef.current.rotation.set(runner.leftArmX, 0, 0);
            if (leftHipRef.current) leftHipRef.current.rotation.x = runner.leftHipX;
            if (rightHipRef.current) rightHipRef.current.rotation.x = runner.rightHipX;
            return;
          }
          if (participant.role === 'striker') {
            const pose = sampleStrikerPose(tl.shotKind, elapsed, tl.contactAtSec);
            if (rootRef.current) {
              rootRef.current.position.set(
                participant.position[0],
                0,
                participant.position[2] + pose.zOffset,
              );
              rootRef.current.rotation.y = participant.rotationY;
            }
            if (torsoRef.current) torsoRef.current.rotation.set(pose.torsoX, pose.torsoY, 0);
            if (headRef.current) headRef.current.rotation.y = -pose.torsoY * 0.5;
            const boundaryCelebrate =
              (tl.isFour || tl.isSix) && elapsed >= 1.6
                ? Math.sin(((elapsed - 1.6) / 0.6) * Math.PI)
                : 0;
            if (rightArmRef.current) {
              rightArmRef.current.rotation.set(
                pose.rightArmX - boundaryCelebrate * 1.4,
                0,
                pose.rightArmZ,
              );
            }
            if (leftArmRef.current) leftArmRef.current.rotation.set(pose.leftArmX, 0, 0);
            if (leftHipRef.current) leftHipRef.current.rotation.x = pose.leftHipX;
            if (rightHipRef.current) rightHipRef.current.rotation.x = pose.rightHipX;
            if (leftKneeRef.current) leftKneeRef.current.rotation.x = pose.leftKneeX;
            if (rightKneeRef.current) rightKneeRef.current.rotation.x = pose.rightKneeX;
            return;
          }
        }

        if (isKeeper) {
          const keeperPose = sampleKeeperPose(tl, elapsed);
          if (keeperPose) {
            if (torsoRef.current) torsoRef.current.rotation.set(keeperPose.torsoX, 0, 0);
            if (rightArmRef.current) rightArmRef.current.rotation.set(keeperPose.armX, 0, 0);
            if (leftArmRef.current) leftArmRef.current.rotation.set(keeperPose.armX, 0, 0);
            return;
          }
        }

        if (participant.role === 'fielder' && tl.nearestFielderId === participant.id) {
          const fielderPose = sampleFielderAction(
            tl,
            participant.position,
            participant.rotationY,
            elapsed,
          );
          if (fielderPose) {
            if (rootRef.current) {
              rootRef.current.position.set(fielderPose.x, fielderPose.y, fielderPose.z);
              rootRef.current.rotation.y = fielderPose.rotationY;
            }
            if (torsoRef.current) torsoRef.current.rotation.set(fielderPose.torsoX, 0, 0);
            if (rightArmRef.current) rightArmRef.current.rotation.set(fielderPose.rightArmX, 0, 0);
            if (leftArmRef.current) leftArmRef.current.rotation.set(fielderPose.leftArmX, 0, 0);
            if (leftHipRef.current) leftHipRef.current.rotation.x = fielderPose.leftHipX;
            if (rightHipRef.current) rightHipRef.current.rotation.x = fielderPose.rightHipX;
            return;
          }
        }
      }
    }

    if (rootRef.current) {
      rootRef.current.position.set(
        participant.position[0],
        participant.position[1],
        participant.position[2],
      );
      rootRef.current.rotation.y = participant.rotationY;
    }
    if (!isKeeper) {
      if (leftHipRef.current) leftHipRef.current.rotation.x = 0;
      if (rightHipRef.current) rightHipRef.current.rotation.x = 0;
      if (leftKneeRef.current) leftKneeRef.current.rotation.x = 0;
      if (rightKneeRef.current) rightKneeRef.current.rotation.x = 0;
    }

    const t = clock.getElapsedTime() + phase;

    if (torsoRef.current) {
      if (participant.role === 'striker') {
        torsoRef.current.rotation.x = 0.28 + Math.sin(t * 2.1) * 0.025;
      } else if (isKeeper) {
        torsoRef.current.rotation.x = 0.52 + Math.sin(t * 1.9) * 0.02;
      } else {
        torsoRef.current.rotation.x = 0.06 + Math.sin(t * 1.5) * 0.02;
      }
    }

    if (headRef.current) {
      headRef.current.rotation.y = Math.sin(t * 0.8) * 0.08;
    }

    if (rightArmRef.current && leftArmRef.current) {
      if (participant.role === 'striker') {
        // Bat tapping & guard adjustment
        const tap = Math.sin(t * 3.4) * 0.09;
        rightArmRef.current.rotation.x = -0.55 + tap;
        leftArmRef.current.rotation.x = -0.52 + tap;
      } else if (participant.role === 'bowler') {
        rightArmRef.current.rotation.x = Math.sin(t * 1.7) * 0.12 - 0.15;
        leftArmRef.current.rotation.x = -Math.sin(t * 1.7) * 0.08 - 0.1;
      } else if (isKeeper) {
        rightArmRef.current.rotation.x = -0.65 + Math.sin(t * 2.0) * 0.04;
        leftArmRef.current.rotation.x = -0.65 + Math.sin(t * 2.0) * 0.04;
      } else {
        rightArmRef.current.rotation.x = Math.sin(t * 1.2) * 0.05;
        leftArmRef.current.rotation.x = -Math.sin(t * 1.2) * 0.05;
      }
    }

    if (rootRef.current && participant.role === 'fielder') {
      rootRef.current.position.y = Math.max(0, Math.sin(t * 2.4) * 0.015);
    }
  });

  const crouchY = isKeeper ? -0.26 : participant.role === 'striker' ? -0.08 : 0;

  return (
    <group
      ref={rootRef}
      position={participant.position}
      rotation={[0, participant.rotationY, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(participant);
      }}
    >
      {/* Ground contact shadow */}
      <mesh
        geometry={PLAYER_GEOS.shadow}
        material={EQUIP_MATS.shadow}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0.12, 0.043, 0.1]}
        scale={[1.35, 0.68, 1]}
      />

      {/* Active / selected highlight ring */}
      {(participant.isActiveHighlight || isSelected) && (
        <mesh
          geometry={PLAYER_GEOS.highlightRing}
          material={isSelected ? EQUIP_MATS.highlightSelected : EQUIP_MATS.highlightActive}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.015, 0]}
        />
      )}

      {/* Lower body (hips + articulated legs) */}
      <group position={[0, crouchY, 0]}>
        <mesh
          geometry={PLAYER_GEOS.hips}
          material={isUmpire ? kit.accent : kit.primary}
          position={[0, 0.86, 0]}
        />

        {/* Left leg */}
        <group ref={leftHipRef} position={[-0.1, 0.82, 0]} rotation={[isKeeper ? -0.65 : 0, 0, 0]}>
          <mesh
            geometry={PLAYER_GEOS.thigh}
            material={isUmpire ? kit.accent : kit.primary}
            position={[0, -0.19, 0]}
          />
          <group ref={leftKneeRef} position={[0, -0.38, 0]} rotation={[isKeeper ? 0.9 : 0, 0, 0]}>
            <mesh
              geometry={PLAYER_GEOS.shin}
              material={isUmpire ? kit.accent : kit.primary}
              position={[0, -0.19, 0]}
            />
            {(isBatter || isKeeper) && (
              <mesh geometry={PLAYER_GEOS.pad} material={EQUIP_MATS.pad} position={[0, -0.18, 0.035]} />
            )}
            <mesh geometry={PLAYER_GEOS.shoe} material={EQUIP_MATS.shoe} position={[0, -0.39, 0.05]} />
          </group>
        </group>

        {/* Right leg */}
        <group ref={rightHipRef} position={[0.1, 0.82, 0]} rotation={[isKeeper ? -0.65 : 0, 0, 0]}>
          <mesh
            geometry={PLAYER_GEOS.thigh}
            material={isUmpire ? kit.accent : kit.primary}
            position={[0, -0.19, 0]}
          />
          <group ref={rightKneeRef} position={[0, -0.38, 0]} rotation={[isKeeper ? 0.9 : 0, 0, 0]}>
            <mesh
              geometry={PLAYER_GEOS.shin}
              material={isUmpire ? kit.accent : kit.primary}
              position={[0, -0.19, 0]}
            />
            {(isBatter || isKeeper) && (
              <mesh geometry={PLAYER_GEOS.pad} material={EQUIP_MATS.pad} position={[0, -0.18, 0.035]} />
            )}
            <mesh geometry={PLAYER_GEOS.shoe} material={EQUIP_MATS.shoe} position={[0, -0.39, 0.05]} />
          </group>
        </group>

        {/* Upper body (torso + head + arms + equipment) */}
        <group ref={torsoRef} position={[0, 0.92, 0]}>
          <mesh geometry={PLAYER_GEOS.torso} material={kit.primary} position={[0, 0.24, 0]} />
          {/* Shoulder accent band */}
          <mesh position={[0, 0.44, 0]} scale={[0.36, 0.06, 0.22]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshLambertMaterial
              color={
                participant.kit === 'india'
                  ? '#f97316'
                  : participant.kit === 'australia'
                    ? '#14532d'
                    : '#0f172a'
              }
            />
          </mesh>

          {/* Head + helmet/hat/cap */}
          <group ref={headRef} position={[0, 0.59, 0]}>
            <mesh geometry={PLAYER_GEOS.head} material={skinMat} />
            {isBatter || isKeeper ? (
              <>
                <mesh geometry={PLAYER_GEOS.helmetDome} material={kit.helmet} position={[0, 0.01, 0]} />
                <mesh geometry={PLAYER_GEOS.visor} material={kit.helmet} position={[0, 0.03, 0.11]} />
                <mesh
                  geometry={PLAYER_GEOS.grille}
                  material={EQUIP_MATS.grille}
                  position={[0, -0.02, 0.115]}
                />
              </>
            ) : isUmpire ? (
              <>
                <mesh geometry={PLAYER_GEOS.hatBrim} material={kit.helmet} position={[0, 0.08, 0]} />
                <mesh geometry={PLAYER_GEOS.hatCrown} material={kit.helmet} position={[0, 0.125, 0]} />
              </>
            ) : (
              <>
                <mesh
                  geometry={PLAYER_GEOS.head}
                  material={hairMat}
                  position={[0, 0.01, -0.015]}
                  scale={[1.01, 0.96, 1.01]}
                />
                <mesh geometry={PLAYER_GEOS.capCrown} material={kit.helmet} position={[0, 0.02, 0]} />
                <mesh geometry={PLAYER_GEOS.visor} material={kit.helmet} position={[0, 0.035, 0.105]} />
              </>
            )}
          </group>

          {/* Left arm */}
          <group ref={leftArmRef} position={[-0.21, 0.43, 0]}>
            <mesh geometry={PLAYER_GEOS.upperArm} material={kit.primary} position={[0, -0.13, 0]} />
            <mesh geometry={PLAYER_GEOS.forearm} material={skinMat} position={[0, -0.36, 0]} />
            {(isBatter || isKeeper) && (
              <mesh
                geometry={PLAYER_GEOS.glove}
                material={EQUIP_MATS.glove}
                position={[0, -0.49, 0]}
                scale={isKeeper ? 1.35 : 1}
              />
            )}
          </group>

          {/* Right arm + Cricket Bat (for batters) */}
          <group ref={rightArmRef} position={[0.21, 0.43, 0]}>
            <mesh geometry={PLAYER_GEOS.upperArm} material={kit.primary} position={[0, -0.13, 0]} />
            <mesh geometry={PLAYER_GEOS.forearm} material={skinMat} position={[0, -0.36, 0]} />
            <group ref={rightHandRef} position={[0, -0.49, 0]} />
            {(isBatter || isKeeper) && (
              <mesh
                geometry={PLAYER_GEOS.glove}
                material={EQUIP_MATS.glove}
                position={[0, -0.49, 0]}
                scale={isKeeper ? 1.35 : 1}
              />
            )}
            {isBatter && (
              <group position={[-0.08, -0.5, 0.08]} rotation={[0.35, 0, -0.18]}>
                <mesh
                  geometry={PLAYER_GEOS.batHandle}
                  material={EQUIP_MATS.batGrip}
                  position={[0, -0.1, 0]}
                />
                <mesh
                  geometry={PLAYER_GEOS.batBlade}
                  material={EQUIP_MATS.batWood}
                  position={[0, -0.46, 0]}
                />
              </group>
            )}
          </group>
        </group>
      </group>

      {/* Optional subtle nameplate / position label */}
      {(showLabel || isSelected) && (
        <PlayerLabelSprite
          text={`${participant.jerseyNumber > 0 ? `#${participant.jerseyNumber} ` : ''}${participant.shortLabel} · ${participant.positionLabel}`}
        />
      )}
    </group>
  );
});
