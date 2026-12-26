import { useLayoutEffect } from 'react';
import { useThree } from '@react-three/fiber';
import type { CelebrationEvent } from './deliveryAction';
import { texture, useTexture } from './textures';
import type { StadiumLiveState } from './useStadiumLiveState';

function screen() {
  return texture(1024, 384, () => {});
}
export function LiveScoreboard({
  live,
  celebration = null,
}: {
  live: StadiumLiveState;
  celebration?: CelebrationEvent | null;
}) {
  const map = useTexture(screen);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const c = (map.image as HTMLCanvasElement).getContext('2d')!;
    c.fillStyle = '#061535';
    c.fillRect(0, 0, 1024, 384);
    c.textAlign = 'center';
    c.fillStyle =
      celebration === 'WICKET'
        ? '#dc2626'
        : celebration === 'SIX'
          ? '#65a30d'
          : celebration === 'FOUR'
            ? '#0284c7'
            : '#2454fd';
    c.fillRect(0, 0, 1024, 85);
    c.fillStyle = '#fff';
    c.font = 'italic 900 56px sans-serif';
    c.fillText(celebration ? `${celebration}!` : 'KRIKBUZZ   LIVE', 512, 65);
    c.font = '900 134px sans-serif';
    c.fillText(
      (live.battingTeam ?? '').slice(0, 3).toUpperCase() +
        '  ' +
        (live.runs ?? '–') +
        '/' +
        (live.wickets ?? '–'),
      512,
      242,
    );
    c.fillStyle = '#cdff45';
    c.font = 'bold 62px sans-serif';
    c.fillText((live.overs ?? '–') + '   OVERS', 512, 338);
    map.needsUpdate = true;
    invalidate();
  }, [map, invalidate, live.battingTeam, live.runs, live.wickets, live.overs, celebration]);
  return (
    <>
      {[0, Math.PI].map((a) => (
        <group key={a} rotation-y={a}>
          <mesh position={[0, 17, -75]}>
            <boxGeometry args={[25, 10, 1]} />
            <meshStandardMaterial color="#172640" />
          </mesh>
          <mesh position={[0, 17, -74.44]}>
            <planeGeometry args={[24, 9]} />
            <meshBasicMaterial map={map} />
          </mesh>
        </group>
      ))}
    </>
  );
}
