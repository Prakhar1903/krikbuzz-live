import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Node 22's --watch crashes with ENOENT if --env-file-if-exists points to a
// missing file. Only attach --env-file when the root .env actually exists.
const envFile = path.resolve(process.cwd(), '../../.env');
const nodeArgs = ['--import', 'tsx', '--watch'];
if (fs.existsSync(envFile)) {
  nodeArgs.unshift(`--env-file=${envFile}`);
}
nodeArgs.push('src/server.ts');

const child = spawn(process.execPath, nodeArgs, { stdio: 'inherit' });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
