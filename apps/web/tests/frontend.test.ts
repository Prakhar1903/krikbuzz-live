import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_MATCH_ID, type PublicMatch } from '@krikbuzz/shared';
import { isRequestCurrent } from '../src/contexts/auth-state';
import { ApiError, apiRequest, buildApiPath } from '../src/services/api';
import { selectDemoMatch } from '../src/services/matches';
import { formatUptime, getInitials, getTeamAbbreviation } from '../src/utils/format';
import { getSafeRedirectPath } from '../src/utils/redirect';
import { validateLoginForm, validateSignupForm } from '../src/utils/validation';

describe('API client response and error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes relative API paths safely', () => {
    expect(buildApiPath('/api/matches')).toBe('/api/matches');
    expect(buildApiPath('/matches')).toBe('/api/matches');
    expect(buildApiPath('auth/me')).toBe('/api/auth/me');
  });

  it('parses successful JSON responses and attaches Bearer token', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ user: { id: '1', name: 'Fan', email: 'a@b.com', role: 'fan' } }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    const result = await apiRequest<{ user: { email: string } }>('/api/auth/me', {
      token: 'sample-token',
      authContext: 'session',
    });

    expect(result.user.email).toBe('a@b.com');
    const [, init] = fetchSpy.mock.calls[0] ?? [];
    const headers = init?.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer sample-token');
    expect(init?.credentials).toBe('same-origin');
  });

  it('times out if the JSON body stalls after headers arrive', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      const stream = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        },
      });
      return new Response(stream, { headers: { 'content-type': 'application/json' } });
    });
    await expect(apiRequest('/matches', { timeoutMs: 25 })).rejects.toMatchObject({
      kind: 'timeout',
    });
  }, 1000);

  it('distinguishes invalid login credentials from expired sessions', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      ),
    );

    await expect(
      apiRequest('/api/auth/login', { method: 'POST', body: {}, authContext: 'login' }),
    ).rejects.toMatchObject({
      kind: 'invalid_credentials',
      status: 401,
      code: 'INVALID_CREDENTIALS',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: 'INVALID_TOKEN', message: 'Authentication token is invalid or expired.' },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      ),
    );

    await expect(
      apiRequest('/api/auth/me', { token: 'expired', authContext: 'session' }),
    ).rejects.toMatchObject({
      kind: 'unauthorized',
      status: 401,
    });
  });

  it('classifies 403, 409, 429, and network failures safely', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Forbidden' } }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(apiRequest('/api/admin/status')).rejects.toMatchObject({ kind: 'forbidden' });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many requests.' } }),
        { status: 429, headers: { 'content-type': 'application/json' } },
      ),
    );
    await expect(apiRequest('/api/auth/login', { method: 'POST' })).rejects.toMatchObject({
      kind: 'rate_limited',
    });

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiRequest('/api/matches')).rejects.toBeInstanceOf(ApiError);
  });

  it('handles non-JSON error bodies without throwing syntax errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Bad Gateway', { status: 502, headers: { 'content-type': 'text/plain' } }),
    );
    await expect(apiRequest('/api/matches')).rejects.toMatchObject({
      kind: 'server',
      status: 502,
    });
  });
});

describe('Match selection and auth state utilities', () => {
  it('selects the demo match by ID rather than assuming index 0', () => {
    const matches: PublicMatch[] = [
      {
        id: 'other',
        teamA: 'England',
        teamB: 'New Zealand',
        format: 'ODI',
        venue: "Lord's, London",
        status: 'scheduled',
      },
      {
        id: DEMO_MATCH_ID,
        teamA: 'India',
        teamB: 'Australia',
        format: 'T20',
        venue: 'Wankhede Stadium, Mumbai',
        status: 'scheduled',
      },
    ];
    expect(selectDemoMatch(matches)?.id).toBe(DEMO_MATCH_ID);
    expect(selectDemoMatch([matches[0]!])).toBeNull();
  });

  it('detects stale auth restoration requests accurately', () => {
    expect(isRequestCurrent(2, 2)).toBe(true);
    expect(isRequestCurrent(1, 2)).toBe(false);
  });

  it('formats initials, team codes, and uptime cleanly', () => {
    expect(getInitials('Aarav Sharma')).toBe('AS');
    expect(getInitials('Rohit')).toBe('RO');
    expect(getTeamAbbreviation('India')).toBe('IND');
    expect(getTeamAbbreviation('Australia')).toBe('AUS');
    expect(formatUptime(45)).toBe('45s');
    expect(formatUptime(3665)).toBe('1h 1m 5s');
  });
});

describe('Safe internal redirect handling', () => {
  it('allows safe internal routes and blocks open redirects or auth loops', () => {
    expect(getSafeRedirectPath('/account')).toBe('/account');
    expect(getSafeRedirectPath('/admin?tab=status')).toBe('/admin?tab=status');
    expect(getSafeRedirectPath('https://evil.example')).toBe('/');
    expect(getSafeRedirectPath('//evil.example')).toBe('/');
    expect(getSafeRedirectPath('/\\evil.example')).toBe('/');
    expect(getSafeRedirectPath('javascript:alert(1)')).toBe('/');
    expect(getSafeRedirectPath('/login')).toBe('/');
    expect(getSafeRedirectPath('/signup')).toBe('/');
    expect(getSafeRedirectPath('/login?next=/account')).toBe('/');
    expect(getSafeRedirectPath('/signup/#form')).toBe('/');
    expect(getSafeRedirectPath(null, '/account')).toBe('/account');
  });
});

describe('Form validation', () => {
  it('validates signup form bounds and preserves untrimmed passwords', () => {
    expect(
      validateSignupForm({
        name: 'A',
        email: 'bad',
        password: 'short',
        confirmPassword: 'other',
      }),
    ).toMatchObject({
      name: expect.any(String),
      email: expect.any(String),
      password: expect.any(String),
      confirmPassword: expect.any(String),
    });

    // Leading/trailing spaces count as intentional password characters
    expect(
      validateSignupForm({
        name: 'Aarav Sharma',
        email: 'aarav@example.com',
        password: '  pass  ',
        confirmPassword: '  pass  ',
      }),
    ).toEqual({});

    expect(
      validateSignupForm({
        name: 'Aarav Sharma',
        email: 'aarav@example.com',
        password: '  pass  ',
        confirmPassword: 'pass',
      }).confirmPassword,
    ).toBeDefined();
  });

  it('validates login form inputs', () => {
    expect(validateLoginForm({ email: '', password: '' })).toMatchObject({
      email: expect.any(String),
      password: expect.any(String),
    });
    expect(validateLoginForm({ email: 'fan@example.com', password: 'secret' })).toEqual({});
  });
});

describe('layout shift safeguards', () => {
  it('reserves the scrollbar gutter and a minimum content height so initial load does not jump', () => {
    const css = readFileSync('src/styles/globals.css', 'utf8');
    expect(css).toContain('scrollbar-gutter: stable;');
    expect(css).toMatch(/main#main-content\s*\{\s*min-height:\s*calc\(100dvh - 160px\);/);
  });
});
