import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

export function pwaPreloadPlugin(): Plugin {
  let root = '';
  let dist = '';
  return {
    name: 'krikbuzz-offline-shell',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      dist = path.resolve(root, config.build.outDir);
    },
    closeBundle() {
      const source = readFileSync(path.join(root, 'sw/sw.js'), 'utf8');
      const hash = createHash('sha256').update(source);
      const urls = readdirSync(dist, { recursive: true, encoding: 'utf8' })
        .map(name => name.split(path.sep).join('/'))
        .filter(name => /^(index\.html|theme-init\.js|manifest\.webmanifest|favicon\.svg|(?:assets|icons|flags|images|fonts)\/.+\.(?:m?js|css|woff2?|png|jpg|svg|webp|avif))$/.test(name)
          && !name.includes('TrajectoryPanel'))
        .sort();
      for (const url of urls) hash.update(url).update(readFileSync(path.join(dist, url)));
      const version = hash.digest('hex').slice(0, 20);
      const files = urls.map(url => '/' + url);
      writeFileSync(path.join(dist, 'sw.js'),
        `const version = '${version}';\nconst files = ${JSON.stringify(files)};\n${source}`);
    },
  };
}
