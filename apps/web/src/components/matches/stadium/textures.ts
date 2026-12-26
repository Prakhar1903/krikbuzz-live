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
  return texture(1536, 1536, (c) => {
    const rand = noise(203);
    for (let i = 0; i < 24; i++) {
      c.fillStyle = i % 2 ? '#357943' : '#478848';
      c.fillRect(i * 64, 0, 64, 1536);
    }
    for (let i = 0; i < 90000; i++) {
      c.fillStyle = rand() > 0.5 ? '#ffffff10' : '#00180522';
      c.fillRect(rand() * 1536, rand() * 1536, 2, 3);
    }
    // Broad tonal variation breaks up the uniform mowing stripes.
    for (const [x, y] of [
      [370, 410],
      [1190, 410],
      [370, 1160],
      [1190, 1160],
    ]) {
      const light = c.createRadialGradient(x!, y!, 0, x!, y!, 570);
      light.addColorStop(0, '#d5ffd432');
      light.addColorStop(1, '#d5ffd400');
      c.fillStyle = light;
      c.fillRect(0, 0, 1536, 1536);
    }
    const shade = c.createRadialGradient(768, 768, 0, 768, 768, 770);
    shade.addColorStop(0, '#ccff8433');
    shade.addColorStop(0.78, '#043b1808');
    shade.addColorStop(1, '#001621aa');
    c.fillStyle = shade;
    c.fillRect(0, 0, 1536, 1536);
    c.strokeStyle = '#ffffffad';
    c.lineWidth = 2;
    c.setLineDash([7, 10]);
    c.beginPath();
    c.roundRect(488, 328, 560, 880, 280);
    c.stroke();
    c.setLineDash([]);
    c.strokeStyle = '#fcffdd';
    c.lineWidth = 4;
    c.beginPath();
    c.arc(768, 768, 730, 0, Math.PI * 2);
    c.stroke();
  });
}

export function wicketStrip() {
  return texture(256, 1024, (c) => {
    const rand = noise(50);
    c.fillStyle = '#c5ab79';
    c.fillRect(0, 0, 256, 1024);
    for (let i = 0; i < 15000; i++) {
      c.fillStyle = rand() > 0.5 ? '#51280922' : '#ffefcc44';
      c.fillRect(256 * rand(), 1024 * rand(), 4, rand() * 10);
    }
    for (const y of [95, 929]) {
      c.fillStyle = '#7a4a2222';
      for (let i = 0; i < 90; i++) c.fillRect(64 + rand() * 128, y + rand() * 68 - 34, 10, 7);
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
  return texture(2048, 1024, (c) => {
    const rand = noise(76);
    const g = c.createLinearGradient(0, 0, 0, 1024);
    g.addColorStop(0, '#03091e');
    g.addColorStop(0.65, '#132b5b');
    g.addColorStop(1, '#9d77aa');
    c.fillStyle = g;
    c.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 400; i++) {
      c.fillStyle = '#ffffff99';
      c.fillRect(rand() * 2048, rand() * 850, 2, 2);
    }
    for (let x = 0; x < 2048; x += 32) {
      const y = 685 + rand() * 245;
      c.fillStyle = '#101e3c';
      c.fillRect(x, y, 30, 350);
      for (let j = y + 6; j < 1024; j += 10)
        for (let k = 4; k < 28; k += 7) {
          if (rand() > 0.65) {
            c.fillStyle = rand() > 0.5 ? '#ffda91' : '#91cdff';
            c.fillRect(x + k, j, 4, 5);
          }
        }
    }
  });
}
