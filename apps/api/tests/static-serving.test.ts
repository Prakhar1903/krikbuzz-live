import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from './helpers.js';

describe('Production frontend static serving and SPA fallback', () => {
  let pool: Pool;
  let tempWebDist: string;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTestDatabase(pool);

    tempWebDist = await fs.mkdtemp(path.join(os.tmpdir(), 'krikbuzz-web-dist-'));
    await fs.mkdir(path.join(tempWebDist, 'assets'), { recursive: true });
    await fs.writeFile(
      path.join(tempWebDist, 'index.html'),
      '<!doctype html><html><head><title>Krikbuzz Live</title></head><body><div id="root"></div></body></html>',
    );
    await fs.writeFile(path.join(tempWebDist, 'assets', 'app-abc123.js'), 'console.log("ok");');
    await fs.writeFile(path.join(tempWebDist, 'assets', 'style-abc123.css'), 'body{margin:0}');
    await fs.writeFile(
      path.join(tempWebDist, 'favicon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
  });

  afterAll(async () => {
    await fs.rm(tempWebDist, { recursive: true, force: true });
    await pool.end();
  });

  it('serves built static assets with correct MIME types and immutable cache headers', async () => {
    const app = createApp({ config: createTestConfig(), pool, webDistDir: tempWebDist });

    const jsRes = await request(app).get('/assets/app-abc123.js');
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers['content-type']).toMatch(/javascript/);
    expect(jsRes.headers['cache-control']).toContain('immutable');

    const cssRes = await request(app).get('/assets/style-abc123.css');
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers['content-type']).toMatch(/text\/css/);

    const svgRes = await request(app).get('/favicon.svg');
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers['content-type']).toMatch(/image\/svg\+xml/);
  });

  it('serves index.html for React Router client routes', async () => {
    const app = createApp({ config: createTestConfig(), pool, webDistDir: tempWebDist });

    for (const route of ['/', '/login', '/signup', '/account', '/admin', '/nonexistent-page']) {
      const res = await request(app).get(route);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.text).toContain('<div id="root"></div>');
    }
  });

  it('returns 404 (not index.html) for missing static assets', async () => {
    const app = createApp({ config: createTestConfig(), pool, webDistDir: tempWebDist });

    const missingJs = await request(app).get('/assets/does-not-exist.js');
    expect(missingJs.status).toBe(404);
    expect(missingJs.text).not.toContain('<div id="root"></div>');

    const missingImg = await request(app).get('/images/missing.webp');
    expect(missingImg.status).toBe(404);
    expect(missingImg.text).not.toContain('<div id="root"></div>');
  });

  it('keeps /api/health, unknown /api/* JSON 404, and reserved /ws paths intact', async () => {
    const app = createApp({ config: createTestConfig(), pool, webDistDir: tempWebDist });

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok' });

    const unknownApi = await request(app).get('/api/does-not-exist');
    expect(unknownApi.status).toBe(404);
    expect(unknownApi.headers['content-type']).toMatch(/application\/json/);
    expect(unknownApi.body.error.code).toBe('NOT_FOUND');

    const reservedWs = await request(app).get('/ws');
    expect(reservedWs.status).toBe(404);
    expect(reservedWs.headers['content-type']).toMatch(/application\/json/);
    expect(reservedWs.text).not.toContain('<div id="root"></div>');
  });
});
