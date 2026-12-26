import { memo } from 'react';
import { texture, useTexture } from './textures';

function bulbs() {
  return texture(512, 224, (c) => {
    c.fillStyle = '#849cba';
    c.fillRect(0, 0, 512, 224);
    for (let x = 16; x < 512; x += 32)
      for (let y = 16; y < 224; y += 32) {
        c.fillStyle = 'white';
        c.beginPath();
        c.arc(x, y, 14, 0, 2 * Math.PI);
        c.fill();
      }
  });
}
function bloom() {
  return texture(256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, '#ffffffee');
    g.addColorStop(0.24, '#d4f7ff88');
    g.addColorStop(0.52, '#78beff33');
    g.addColorStop(1, '#408bff00');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  });
}
export const Floodlights = memo(function Floodlights() {
  const panel = useTexture(bulbs),
    glow = useTexture(bloom);
  return (
    <>
      {[-1, 1].flatMap((x) =>
        [-1, 1].map((z) => (
          <group
            key={x + ':' + z}
            position={[x * 48, 0, z * 78]}
            rotation-y={Math.atan2(-x * 48, -z * 78)}
          >
            {[-1, 1].map((i) => (
              <mesh key={i} position={[i * 1.6, 20.5, 0]}>
                <cylinderGeometry args={[0.32, 0.65, 41, 8]} />
                <meshStandardMaterial color="#8498b7" />
              </mesh>
            ))}
            {Array.from({ length: 6 }, (_, i) => (
              <mesh key={i} position-y={24 + i * 3} rotation-z={i % 2 ? 0.78 : -0.78}>
                <boxGeometry args={[4.5, 0.23, 0.25]} />
                <meshBasicMaterial color="#91a5c8" />
              </mesh>
            ))}
            <group position-y={41} rotation-x={0.33}>
              <mesh>
                <boxGeometry args={[15.6, 7.4, 1]} />
                <meshStandardMaterial color="#304967" />
              </mesh>
              <mesh position-z={0.55}>
                <planeGeometry args={[15, 6.8]} />
                <meshBasicMaterial map={panel} />
              </mesh>
              <sprite scale={[48, 36, 1]} position-z={2}>
                <spriteMaterial map={glow} transparent depthWrite={false} />
              </sprite>
            </group>
          </group>
        )),
      )}
    </>
  );
});
