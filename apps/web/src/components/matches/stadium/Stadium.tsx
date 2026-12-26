import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { DoubleSide, type InstancedMesh, Object3D, RepeatWrapping } from 'three';
import { STADIUM_METRICS as m } from '../../../utils/stadiumMetrics';
import { gallery, lawn, ribbon, skyline, useTexture, wicketStrip, texture } from './textures';

function Tier({
  bottom,
  top,
  y,
  h,
  paint,
  repeats = 1,
}: {
  bottom: number;
  top: number;
  y: number;
  h: number;
  paint: typeof gallery;
  repeats?: number;
}) {
  const map = useTexture(paint);
  useLayoutEffect(() => {
    map.wrapS = RepeatWrapping;
    map.repeat.x = -repeats;
    map.needsUpdate = true;
  }, [map, repeats]);
  return (
    <mesh position={[0, y + h / 2, 0]}>
      <cylinderGeometry args={[top, bottom, h, 144, 1, true]} />
      <meshBasicMaterial side={DoubleSide} map={map} />
    </mesh>
  );
}

function Roof() {
  const ref = useRef<InstancedMesh>(null);
  const parts = useMemo(
    () =>
      [
        // radius, elevation, width, height, depth, roof slope
        [92, 13, 0.6, 26, 0.6, 0],
        [84, 25, 0.5, 0.5, 19, -0.14],
        [84, 25.6, 12.3, 0.35, 18, -0.14],
        [76, 24.5, 9.94, 0.8, 0.35, 0],
        [80, 11, 10.5, 3, 1, 0],
        [79.3, 11, 0.2, 3, 1, 0],
      ] as const,
    [],
  );
  useLayoutEffect(() => {
    const obj = new Object3D();
    for (let i = 0; i < 48; i++) {
      const angle = (i * Math.PI) / 24;
      parts.forEach(([r, y, w, h, d, slope], j) => {
        obj.position.set(Math.sin(angle) * r, y, Math.cos(angle) * r);
        obj.rotation.set(slope, angle, 0, 'YXZ');
        obj.scale.set(w, h, d);
        obj.updateMatrix();
        ref.current!.setMatrixAt(i * parts.length + j, obj.matrix);
      });
    }
    ref.current!.instanceMatrix.needsUpdate = true;
  }, [parts]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, 48 * parts.length]}>
      <boxGeometry />
      <meshStandardMaterial color="#8b9cc1" />
    </instancedMesh>
  );
}

function Pitch() {
  const map = useTexture(wicketStrip);
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} position-y={0.025}>
        <planeGeometry args={[m.pitchWidth, 24]} />
        <meshBasicMaterial map={map} />
      </mesh>
      {[-1, 1].map((sign) => (
        <group key={sign} position-z={(sign * m.pitchLength) / 2} rotation-y={sign === 1 ? 0 : Math.PI}>
          <mesh position={[0, 0.035, -1.22]}>
            <boxGeometry args={[3.66, 0.012, 0.055]} />
            <meshBasicMaterial />
          </mesh>
          <mesh position-y={0.035}>
            <boxGeometry args={[2.64, 0.012, 0.05]} />
            <meshBasicMaterial />
          </mesh>
          {[-1, 1].map((side) => (
            <mesh key={side} position={[side * 1.32, 0.035, 0.1]}>
              <boxGeometry args={[0.05, 0.012, 2.7]} />
              <meshBasicMaterial />
            </mesh>
          ))}
          {[-0.095, 0, 0.095].map((x) => (
            <group key={x}>
              <mesh position={[x, 0.39, 0]}>
                <cylinderGeometry args={[0.019, 0.019, 0.72, 10]} />
                <meshStandardMaterial color="#1452e9" />
              </mesh>
              <mesh position={[x, 0.72, 0]}>
                <cylinderGeometry args={[0.02, 0.02, 0.07, 10]} />
                <meshBasicMaterial color="#e1fe5a" />
              </mesh>
              <mesh rotation-y={0.64} position={[x + 0.24, 0.039, 0.32]}>
                <boxGeometry args={[0.028, 0.001, 0.8]} />
                <meshBasicMaterial transparent opacity={0.27} color="#38250c" />
              </mesh>
            </group>
          ))}
          {[-0.05, 0.05].map((x) => (
            <mesh key={x} position={[x, 0.766, 0]}>
              <boxGeometry args={[0.096, 0.021, 0.022]} />
              <meshBasicMaterial color="#edffbf" />
            </mesh>
          ))}
        </group>
      ))}
    </>
  );
}

export const Stadium = memo(function Stadium() {
  const grass = useTexture(lawn);
  return (
    <>
      <group scale={[m.groundRadiusX / m.groundRadiusZ, 1, 1]}>
        <mesh rotation-x={-Math.PI / 2}>
          <circleGeometry args={[65, 160]} />
          <meshBasicMaterial map={grass} />
        </mesh>
        <Tier bottom={63} top={63.3} y={0} h={0.38} paint={ribbon} repeats={64} />
        <Tier bottom={65} top={65} y={0} h={1.45} paint={ribbon} repeats={18} />
        <Tier bottom={65} top={79} y={1.45} h={8.6} paint={gallery} repeats={16} />
        <Tier bottom={78} top={78} y={9.5} h={1.2} paint={ribbon} repeats={24} />
        <Tier bottom={78} top={78} y={10.7} h={2.2} paint={boxes} repeats={16} />
        <Tier bottom={77} top={77} y={12.9} h={0.4} paint={ribbon} repeats={48} />
        <Tier bottom={77} top={92} y={13.3} h={11} paint={gallery} repeats={19} />
        <Roof />
        <Tier bottom={195} top={195} y={-8} h={175} paint={skyline} repeats={5} />
      </group>
      <group position={[86, 0, 0]} rotation-y={-Math.PI / 2}>
        <mesh position-y={15}>
          <boxGeometry args={[35, 18, 12]} />
          <meshStandardMaterial color="#172e52" />
        </mesh>
        {[9, 14, 19].map((y) => (
          <group key={y} position-y={y}>
            <mesh position-z={6.1}>
              <boxGeometry args={[33, 3.4, 0.1]} />
              <meshBasicMaterial color="#497397" />
            </mesh>
            <mesh position={[0, 1.55, 6.22]}>
              <boxGeometry args={[33, 0.2, 0.15]} />
              <meshBasicMaterial color="#ffe0a2" />
            </mesh>
            <mesh position={[0, -1.8, 6]}>
              <boxGeometry args={[36, 0.5, 4]} />
              <meshStandardMaterial color="#cce2fb" />
            </mesh>
          </group>
        ))}
        {Array.from({ length: 12 }, (_, i) => (
          <mesh key={i} position={[i * 3 - 16.5, 14, 6.3]}>
            <boxGeometry args={[0.3, 15, 0.5]} />
            <meshStandardMaterial color="#0f2034" />
          </mesh>
        ))}
        <mesh position={[0, 24, 1]}>
          <boxGeometry args={[38, 0.6, 17]} />
          <meshStandardMaterial color="#cce2fb" />
        </mesh>
      </group>
      <Pitch />
    </>
  );
});

function boxes() {
  return texture(512, 64, (c) => {
    for (let x = 0; x < 512; x += 32) {
      c.fillStyle = x % 96 === 0 ? '#ffd49b' : '#91b9e4';
      c.fillRect(x, 0, 29, 64);
      c.fillStyle = '#243e65';
      c.fillRect(x, 8, 29, 40);
      c.fillStyle = '#101e38';
      c.fillRect(x, 51, 29, 13);
    }
  });
}
