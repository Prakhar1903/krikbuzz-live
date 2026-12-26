import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import https from 'node:https';
import { WebSocket } from 'ws';

const BASE = 'https://krikbuzz-api-production.up.railway.app';
const WS_BASE = 'wss://krikbuzz-api-production.up.railway.app';

function httpsGet(path) {
  return new Promise((resolve, reject) => {
    https.get(`${BASE}${path}`, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

function httpsPost(path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const req = https.request(`${BASE}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function main() {
  const health = await httpsGet('/api/health');
  const matches = await httpsGet('/api/matches');
  const matchBody = JSON.parse(matches.body);
  const matchMeta = matchBody.matches?.find(m => m.id === 'demo') ?? {};
  const currentInnings = typeof matchMeta.currentInnings === 'number' ? matchMeta.currentInnings : null;
  const currentOver = Number(matchMeta.overs ?? 0);
  const completedOvers = Number.isNaN(currentOver) ? 0 : Math.floor(currentOver);
  const predictionOver = completedOvers + 1;

  const leaderboard = await httpsGet('/api/matches/demo/leaderboard');

  assert.equal(health.status, 200);
  assert.equal(leaderboard.status, 200);
  assert.ok(Number.isSafeInteger(matchMeta.latestSeq));
  const writes = {};
  if (process.argv.includes('--allow-production-writes')) {
    const signup = await httpsPost('/api/auth/signup', {
      name: 'Railway Audit Fan',
      email: `railway-audit-${Date.now()}@example.com`,
      password: randomUUID(),
    });
    const signupBody = JSON.parse(signup.body);
    const token = signupBody.token;
    assert.ok(token, 'Audit signup failed');

    const prediction = await httpsPost('/api/matches/demo/predictions', { innings: currentInnings ?? 1, over: predictionOver, bucket: '6-10' }, {
      authorization: `Bearer ${token}`,
    });

    const chatOk = await httpsPost('/api/matches/demo/chat', { text: 'Great shot!' }, {
      authorization: `Bearer ${token}`,
    });
    const chatAbuse = await httpsPost('/api/matches/demo/chat', { text: 'You are an idiot' }, {
      authorization: `Bearer ${token}`,
    });

    const ask = await httpsPost('/api/matches/demo/ask', { question: 'What is the current score?' }, {
      authorization: `Bearer ${token}`,
    });

    Object.assign(writes, { prediction: prediction.status, chat: chatOk.status, abuse: chatAbuse.status, ask: ask.status });
  }

  const since = Math.max(0, matchMeta.latestSeq - 20);
  const replay = await httpsGet(`/api/matches/demo/balls?since=${since}`);
  const replayBody = JSON.parse(replay.body);
  const lastReplaySeq = replayBody.balls?.length ? replayBody.balls[replayBody.balls.length - 1]?.seq : null;

  assert.equal(replay.status, 200);
  assert.ok(lastReplaySeq >= matchMeta.latestSeq && lastReplaySeq !== null);
  assert.ok(replayBody.balls.every((ball, i) => ball.seq === since + i + 1));
  const wsUrl = `${WS_BASE}/ws?matchId=demo&since=${lastReplaySeq}`;
  const ws = new WebSocket(wsUrl, { handshakeTimeout: 10000 });
  const frames = [];
  let resolved = false;
  const done = () => { if (!resolved) { resolved = true; ws.close(); } };
  ws.on('message', (raw) => {
    frames.push(JSON.parse(raw.toString()));
    if (frames.length >= 5) done();
  });
  await new Promise((resolve) => {
    const timer = setTimeout(() => { resolve(); }, 18000);
    ws.once('error', done);
    ws.once('close', () => { clearTimeout(timer); resolve(); });
  });
  done();

  const ballFrames = frames.filter((f) => f.type === 'ball');
  const seqs = ballFrames.map((f) => f.seq).filter((v) => typeof v === 'number');
  const uniqueSeqs = [...new Set(seqs)];
  const ordered = seqs.every((seq, i) => seq === lastReplaySeq + i + 1);
  assert.ok(ordered && seqs.length >= 5, 'Expected five contiguous live balls');
  console.log(JSON.stringify({
    health: health.status, latestSeq: matchMeta.latestSeq, leaderboard: leaderboard.status, writes,
    replay: { status: replay.status, balls: replayBody.balls?.length ?? 0, lastSeq: lastReplaySeq },
    ws: { frames: frames.length, ballFrames: ballFrames.length, uniqueSeqs: uniqueSeqs.length, ordered },
  }, null, 2));
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
