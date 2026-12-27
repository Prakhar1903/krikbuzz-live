import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createScorecardEnvelope, isStaleEnvelope, isValidScorecardEnvelope } from '../src/pwa/pwaCore';
import { offlineSnapshot } from '../src/utils/offlineSnapshot';
import type { ScorecardResponse } from '../src/types/liveMatch';

const card = {
  match: { id: 'demo', cycleId: 'a', cycleNumber: 1, latestSeq: 20, teamA: 'India', teamB: 'Australia' },
  currentInnings: { inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia',
    runs: 30, wickets: 1, overs: '3.2', battingScorecard: [], bowlingScorecard: [],
    fallOfWickets: [], extras: {} },
  completedInnings: [], recentDeliveries: [{ seq: 20 }], result: null,
} as unknown as ScorecardResponse;

afterEach(() => vi.unstubAllGlobals());

describe('saved scorecard', () => {
  const valid = createScorecardEnvelope(card);
  it('saves only scorecard fields and omits the delivery feed', () => {
    expect(isValidScorecardEnvelope(valid, 'demo')).toBe(true);
    expect(valid.payload.recentDeliveries).toEqual([]);
    expect(isValidScorecardEnvelope(valid, 'other')).toBe(false);
  });
  it.each([{ schemaVersion: 0 }, { cycleId: 'wrong' }, { cycleNumber: 4 }, { latestSeq: 50 },
    { savedAt: '2020-01-01' }, { payload: { ...card, currentInnings: {} } }])('rejects %j', patch => {
    expect(isValidScorecardEnvelope({ ...valid, ...patch }, 'demo')).toBe(false);
  });
  it('rejects late writes while allowing an advancing cycle', () => {
    expect(isStaleEnvelope(valid, { ...valid, latestSeq: 19 })).toBe(true);
    expect(isStaleEnvelope(valid, { ...valid, cycleNumber: 2, cycleId: 'b', latestSeq: 21 })).toBe(false);
  });
  it('tolerates missing or inaccessible cache storage', async () => {
    vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined }) });
    expect(await offlineSnapshot.load('demo')).toBeNull();
    vi.stubGlobal('caches', { open: () => { throw new Error('quota'); } });
    expect(await offlineSnapshot.load('demo')).toBeNull();
    expect(await offlineSnapshot.save('demo', card)).toBe(false);
  });
});

it('keeps authenticated, API, mutation and external requests outside the worker', () => {
  const handlers: Record<string, (event: unknown) => void> = {};
  const self = { location: { origin: 'https://test.example' },
    addEventListener: (name: string, fn: (event: unknown) => void) => { handlers[name] = fn; } };
  runInNewContext(readFileSync('sw/sw.js', 'utf8'), {
    self, URL, version: 'test', files: ['/index.html'], caches: { match: async () => true },
  });
  const respondWith = vi.fn();
  for (const path of ['/api/auth/login', '/api/matches/demo/scorecard', '/ws', '/api/admin',
    '/api/matches/demo/chat', '/api/matches/demo/leaderboard', '/api/matches/demo/ask',
    '/api/matches/demo/predictions', 'https://remote.example/index.html', '/assets/private.js']) {
    handlers.fetch!({ request: new Request(new URL(path, self.location.origin)), respondWith });
  }
  const url = self.location.origin + '/index.html';
  handlers.fetch!({ request: new Request(url, { method: 'POST' }), respondWith });
  handlers.fetch!({ request: new Request(url, { headers: { Authorization: 'test' } }), respondWith });
  expect(respondWith).not.toHaveBeenCalled();
  handlers.fetch!({ request: new Request(url), respondWith });
  expect(respondWith).toHaveBeenCalledOnce();
});

it('serves /index.html network-first when online and falls back to cached shell offline', async () => {
  const handlers: Record<string, (event: unknown) => void> = {};
  const self = {
    location: { origin: 'https://test.example' },
    addEventListener: (name: string, fn: (event: unknown) => void) => { handlers[name] = fn; },
  };
  let online = true;
  const freshHtml = { ok: true, source: 'network' };
  const cachedHtml = { ok: true, source: 'cache' };
  runInNewContext(readFileSync('sw/sw.js', 'utf8'), {
    self,
    URL,
    version: 'test',
    files: ['/index.html', '/assets/app.js'],
    caches: { match: async () => cachedHtml },
    fetch: async () => {
      if (!online) throw new Error('offline');
      return freshHtml;
    },
  });

  const responses: Promise<unknown>[] = [];
  handlers.fetch!({
    request: new Request('https://test.example/index.html'),
    respondWith: (p: Promise<unknown>) => responses.push(p),
  });
  expect(await responses[0]).toBe(freshHtml);

  online = false;
  handlers.fetch!({
    request: new Request('https://test.example/index.html'),
    respondWith: (p: Promise<unknown>) => responses.push(p),
  });
  expect(await responses[1]).toBe(cachedHtml);
});
