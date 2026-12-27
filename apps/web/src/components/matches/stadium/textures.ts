import { useEffect, useMemo } from 'react';
import { CanvasTexture, SRGBColorSpace } from 'three';
import { STADIUM_PALETTE } from './StadiumColors';

export function texture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function useTexture(make: () => CanvasTexture) {
  const map = useMemo(make, [make]);
  useEffect(() => () => map.dispose(), [map]);
  return map;
}

// Static details are baked once instead of creating thousands of scene nodes.
function noise(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export function lawn() {
  return texture(1024, 1024, (c) => {
    const rand = noise(203);
    for (let i = 0; i < 24; i++) {
      c.fillStyle = i % 2 ? '#357943' : '#478848';
      c.fillRect(i * (1024 / 24), 0, Math.ceil(1024 / 24), 1024);
    }
    for (let i = 0; i < 22000; i++) {
      c.fillStyle = rand() > 0.5 ? '#ffffff10' : '#00180522';
      c.fillRect(rand() * 1024, rand() * 1024, 2, 2);
    }
    // Broad tonal variation breaks up the uniform mowing stripes.
    for (const [x, y] of [
      [246, 273],
      [793, 273],
      [246, 773],
      [793, 773],
    ]) {
      const light = c.createRadialGradient(x!, y!, 0, x!, y!, 380);
      light.addColorStop(0, '#d5ffd432');
      light.addColorStop(1, '#d5ffd400');
      c.fillStyle = light;
      c.fillRect(0, 0, 1024, 1024);
    }
    const shade = c.createRadialGradient(512, 512, 0, 512, 512, 514);
    shade.addColorStop(0, '#ccff8433');
    shade.addColorStop(0.78, '#043b1808');
    shade.addColorStop(1, '#001621aa');
    c.fillStyle = shade;
    c.fillRect(0, 0, 1024, 1024);
    c.strokeStyle = '#ffffffad';
    c.lineWidth = 2;
    c.setLineDash([5, 7]);
    c.beginPath();
    c.roundRect(325, 218, 374, 588, 186);
    c.stroke();
    c.setLineDash([]);
    c.strokeStyle = '#fcffdd';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(512, 512, 486, 0, Math.PI * 2);
    c.stroke();
  });
}

export function wicketStrip() {
  return texture(256, 512, (c) => {
    const rand = noise(50);
    c.fillStyle = '#c5ab79';
    c.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 6500; i++) {
      c.fillStyle = rand() > 0.5 ? '#51280922' : '#ffefcc44';
      c.fillRect(256 * rand(), 512 * rand(), 4, rand() * 6);
    }
    for (const y of [48, 464]) {
      c.fillStyle = '#7a4a2222';
      for (let i = 0; i < 70; i++) c.fillRect(64 + rand() * 128, y + rand() * 36 - 18, 10, 5);
    }
  });
}

export function gallery() {
  return texture(1024, 256, (c) => {
    const rand = noise(198);
    const colors = [
      '#1761cb',
      '#419bfe',
      '#f19c42',
      '#bfe0ff',
      '#ffc854',
      '#fbfbfd',
      '#465677',
      '#4d7ede',
    ];
    c.fillStyle = '#101b34';
    c.fillRect(0, 0, 1024, 256);
    for (let row = 0; row < 16; row++) {
      const y = row * 16;
      c.fillStyle = '#283955';
      c.fillRect(0, y + 10, 1024, 4);
      for (let x = 0; x < 1024; x += 9) {
        if (x % 256 < 20) {
          c.fillStyle = '#798699';
          c.fillRect(x, y, 9, 13);
          continue;
        }
        const section = Math.floor(x / 128);
        if (rand() < (section % 3 === 0 ? 0.34 : 0.12)) continue;
        const shift = Math.floor(rand() * 3) - 1;
        c.fillStyle = colors[Math.floor(rand() * colors.length)]!;
        c.fillRect(x + shift, y + 5, 6 + rand() * 2, 7 + rand() * 2);
        c.fillStyle = rand() > 0.5 ? '#b97f59' : '#e1ab80';
        c.fillRect(x + 2, y + 1, 4, 5);
        c.fillStyle = '#121929';
        c.fillRect(x + 1, y, 6, 2);
      }
    }
    for (let x = 120; x < 1024; x += 256) {
      c.fillStyle = '#070e22';
      c.fillRect(x, 200, 39, 56);
      c.fillStyle = '#b1ecff';
      c.fillRect(x, 200, 39, 4);
    }
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#02091bbe');
    g.addColorStop(1, '#020f3020');
    c.fillStyle = g;
    c.fillRect(0, 0, 1024, 256);
  });
}

export function ribbon() {
  return texture(1024, 64, (c) => {
    c.fillStyle = '#1951e8';
    c.fillRect(0, 0, 1024, 64);
    c.fillStyle = '#081943';
    c.fillRect(512, 0, 512, 64);
    c.font = 'italic 900 46px sans-serif';
    c.textAlign = 'center';
    c.fillStyle = 'white';
    c.fillText('KRIKBUZZ', 256, 49);
    c.fillStyle = STADIUM_PALETTE.limeAccent;
    c.fillText('KRIKBUZZ  LIVE', 768, 49);
    for (let x = 0; x < 1024; x += 512)
      for (let i = 0; i < 3; i++) c.fillRect(x + 16 + i * 14, 0, 6, 64);
  });
}

export function skyline() {
  return texture(1024, 512, (c) => {
    const rand = noise(76);
    const g = c.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#03091e');
    g.addColorStop(0.65, '#132b5b');
    g.addColorStop(1, '#9d77aa');
    c.fillStyle = g;
    c.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 240; i++) {
      c.fillStyle = '#ffffff99';
      c.fillRect(rand() * 1024, rand() * 425, 1.5, 1.5);
    }
    for (let x = 0; x < 1024; x += 18) {
      const y = 342 + rand() * 122;
      c.fillStyle = '#101e3c';
      c.fillRect(x, y, 16, 175);
      for (let j = y + 4; j < 512; j += 6)
        for (let k = 2; k < 15; k += 4) {
          if (rand() > 0.65) {
            c.fillStyle = rand() > 0.5 ? '#ffda91' : '#91cdff';
            c.fillRect(x + k, j, 2.5, 3);
          }
        }
    }
  });
}
