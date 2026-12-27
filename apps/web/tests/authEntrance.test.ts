import { createElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { evaluatePasswordStrength } from '../src/components/auth/authStrength';
import type * as authLiveScoreModule from '../src/hooks/useAuthLiveScore';
import { resolveBallHighlight } from '../src/hooks/useAuthLiveScore';
import { ThemeProvider } from '../src/contexts/ThemeContext';
import { LoginPage } from '../src/pages/LoginPage';
import { SignupPage } from '../src/pages/SignupPage';
import type { PublicBall } from '../src/types/liveMatch';

vi.mock('../src/hooks/useAuth', () => ({
  useAuth: () => ({
    user: null,
    token: null,
    status: 'unauthenticated',
    isAuthenticated: false,
    sessionNotice: null,
    sessionError: null,
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    restoreSession: vi.fn(),
    expireSession: vi.fn(),
    clearSessionNotice: vi.fn(),
    syncUser: vi.fn(),
  }),
}));

vi.mock('../src/hooks/useAuthLiveScore', async () => {
  const actual = await vi.importActual<typeof authLiveScoreModule>(
    '../src/hooks/useAuthLiveScore',
  );
  return {
    ...actual,
    useAuthLiveScore: () => ({
      loading: false,
      connected: true,
      unavailable: false,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      runs: 142,
      wickets: 3,
      overs: '16.2',
      completedInnings: null,
      target: null,
      recentBalls: [],
      highlight: null,
    }),
  };
});

async function renderPage(node: ReactNode): Promise<string> {
  const errors: unknown[] = [];
  const stream = await renderToReadableStream(
    createElement(ThemeProvider, null, createElement(MemoryRouter, null, node)),
    { onError: (err) => { errors.push(err); } },
  );
  await stream.allReady;
  expect(errors).toEqual([]);
  return new Response(stream).text();
}

describe('Auth Entrance helpers and pages', () => {
  it('evaluates cricket-themed signup password strength across levels', () => {
    expect(evaluatePasswordStrength('abc')).toMatchObject({ score: 0, label: 'In the nets' });
    expect(evaluatePasswordStrength('abcdefgh')).toMatchObject({ score: 1, label: 'Soft edge' });
    expect(evaluatePasswordStrength('abcdefgh1')).toMatchObject({ score: 2, label: 'Steady crease' });
    expect(evaluatePasswordStrength('Abcdefghijkl1')).toMatchObject({ score: 3, label: 'Clean strike' });
    expect(evaluatePasswordStrength('Abcdefghijkl1!')).toMatchObject({
      score: 4,
      label: 'Unbeatable guard',
    });
  });

  it('resolves subtle highlights for wickets, sixes, and fours only', () => {
    const base = {
      seq: 10,
      isWicket: false,
      boundary: null,
    } as unknown as PublicBall;
    expect(resolveBallHighlight(base)).toBeNull();
    expect(resolveBallHighlight({ ...base, boundary: 4 })).toMatchObject({ kind: 'four', label: 'FOUR!' });
    expect(resolveBallHighlight({ ...base, boundary: 6 })).toMatchObject({ kind: 'six', label: 'SIX!' });
    expect(resolveBallHighlight({ ...base, isWicket: true, boundary: 4 })).toMatchObject({
      kind: 'wicket',
      label: 'WICKET!',
    });
  });

  it('renders LoginPage and SignupPage with broadcast headline, live scoreboard, and guest escape', async () => {
    const loginHtml = await renderPage(createElement(LoginPage));
    expect(loginHtml).toContain('Every ball.');
    expect(loginHtml).toContain('Every emotion.');
    expect(loginHtml).toContain('One game.');
    expect(loginHtml).toContain('Welcome back, skipper.');
    expect(loginHtml).toContain('Your match is already underway.');
    expect(loginHtml).toContain('142');
    expect(loginHtml).toContain('16.2');
    expect(loginHtml).toContain('Continue as guest');

    const signupHtml = await renderPage(createElement(SignupPage));
    expect(signupHtml).toContain('Join the stands.');
    expect(signupHtml).toContain('Predict every over. Climb the leaderboard. Be part of the action.');
    expect(signupHtml).toContain('Continue as guest');
  });
});
