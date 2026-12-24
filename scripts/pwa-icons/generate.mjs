// Run from the repository root on Linux with gdk-pixbuf-thumbnailer and Pillow.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const output = path.resolve('apps/web/public/icons');
const work = mkdtempSync(path.join(tmpdir(), 'krikbuzz-icons-'));
try {
  execFileSync('gdk-pixbuf-thumbnailer', ['-s', '1024', path.resolve('apps/web/public/favicon.svg'), 'source.png'], { cwd: work });
  execFileSync('python3', ['-c', `
from PIL import Image
src = Image.open('source.png').convert('RGBA')
for size in [192, 512]:
    for purpose, scale in [('', 1), ('maskable-', 0.72)]:
        side = round(size * scale)
        logo = src.resize((side, side), Image.Resampling.LANCZOS)
        img = Image.new('RGB', (size, size), '#081632')
        img.paste(logo, ((size-side)//2,)*2, logo)
        if len(set(img.getdata())) < 10: raise ValueError('Empty icon')
        img.save(f'pwa-icon-{purpose}{size}.png')
`], { cwd: work });
  mkdirSync(output, { recursive: true });
  for (const size of [192, 512]) {
    for (const variant of ['', 'maskable-']) {
      const name = `pwa-icon-${variant}${size}.png`;
      copyFileSync(path.join(work, name), path.join(output, name));
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
