import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { pwaPreloadPlugin } from '../sw-preload';

it('precaches the saved scorecard and its static imports without fetching the stadium', async () => {
  const root = mkdtempSync(join(tmpdir(), 'krikbuzz-offline-test-'));
  try {
    mkdirSync(join(root, 'sw'));
    writeFileSync(join(root, 'sw/sw.js'), '// fixture worker');
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
    writeFileSync(
      join(root, 'main.js'),
      "window.card = () => import('./FullScorecard.js'); window.scene = () => import('./StadiumView.js');",
    );
    writeFileSync(
      join(root, 'FullScorecard.js'),
      "import { runs } from './format.js'; export const score = runs(12);",
    );
    writeFileSync(join(root, 'format.js'), "export const runs = n => n + ' runs';");
    writeFileSync(join(root, 'StadiumView.js'), "export const scene = 'stadium';");
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [pwaPreloadPlugin()],
      build: {
        rollupOptions: { output: { manualChunks: { scoreFormat: [join(root, 'format.js')] } } },
      },
    });
    const worker = readFileSync(join(root, 'dist/sw.js'), 'utf8');
    expect(worker).toContain('/assets/index-');
    expect(worker).toContain('/assets/FullScorecard-');
    expect(worker).toContain('/assets/scoreFormat-');
    expect(worker).not.toContain('StadiumView');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
