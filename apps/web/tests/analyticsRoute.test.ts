import { createElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { HomePage } from '../src/pages/HomePage';
import { initialLiveMatchState } from '../src/utils/liveMatchReducer';

vi.mock('../src/hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    state: {
      ...initialLiveMatchState, initialized: true, connectionStatus: 'live',
      scorecard: {
        match: { id: 'demo', cycleId: 'cycle-1', teamA: 'India', teamB: 'Australia', latestSeq: 42 },
        currentInnings: null, completedInnings: [], recentDeliveries: [],
      },
    },
  }),
}));
vi.mock('../src/hooks/useAuth', () => ({ useAuth: () => ({}) }));
vi.mock('../src/components/layout/AppLayout', () => ({
  AppLayout: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/components/matches/MatchScoreboard', () => ({ MatchScoreboard: () => null }));
vi.mock('../src/components/matches/WagonWheelPanel', () => ({ WagonWheelPanel: () => 'Wheel loaded' }));
vi.mock('../src/components/matches/PitchMapPanel', () => ({ PitchMapPanel: () => null }));
vi.mock('../src/components/matches/StadiumView', () => ({
  default: ({ scorecard }: { scorecard: { match: { latestSeq: number } } }) =>
    'Stadium delivery ' + scorecard.match.latestSeq,
}));

it.each([
  ['/?tab=analytics', 'Wheel loaded'],
  ['/?tab=analytics&view=stadium', 'Stadium delivery 42'],
])('renders the live match and Analytics at %s', async (url, expected) => {
  const errors: unknown[] = [];
  const stream = await renderToReadableStream(
    createElement(MemoryRouter, { initialEntries: [url] }, createElement(HomePage)),
    { onError: error => { errors.push(error); } },
  );
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(errors).toEqual([]);
  expect(html).toContain('India vs Australia');
  expect(html).toContain('Stadium');
  expect(html).toContain(expected);
});
