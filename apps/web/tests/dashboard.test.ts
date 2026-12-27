import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MatchNavigation, isPrimaryTab, type MatchTab } from '../src/components/matches/MatchNavigation';
import { StickyScoreboard } from '../src/components/matches/StickyScoreboard';

const tabs: MatchTab[] = [
  'live',
  'scorecard',
  'analytics',
  'predictions',
  'leaderboard',
  'chat',
  'ask',
  'recap',
  'info',
];

it.each(tabs)('links %s to its panel and keeps one primary keyboard stop', (activeTab) => {
  const html = renderToStaticMarkup(
    createElement(MatchNavigation, {
      activeTab,
      onSelectTab: () => {},
      chatUnreadCount: 2,
      hasRecapIndicator: true,
    }),
  );
  expect(html.match(/role="tab"/g)).toHaveLength(5);
  expect(html.match(/aria-selected="true"/g) ?? []).toHaveLength(isPrimaryTab(activeTab) ? 1 : 0);
  if (!isPrimaryTab(activeTab)) expect(html).toContain('aria-current="page"');
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain('Ask the Match shortcut');
  expect(html.match(/tabindex="0"/gi)).toHaveLength(1);
  expect(html).toContain(`aria-controls="tabpanel-${activeTab}"`);
  expect(html).toContain('Fan Chat, 2 unread messages');
});

it('keeps the score and return action available during reconnect', () => {
  const html = renderToStaticMarkup(
    createElement(StickyScoreboard, {
      visible: true,
      matchStatus: 'live',
      connectionStatus: 'reconnecting',
      battingTeam: 'Australia',
      runs: 165,
      wickets: 9,
      overs: '19.5',
      currentRunRate: 8.32,
      situationText: 'Need 2 from 1',
      moment: null,
      onReturnToTop: () => {},
    }),
  );
  expect(html).toContain('SYNC');
  expect(html).toContain('165/9');
  expect(html).toContain('Return to main scoreboard');
});

it('shows both totals, the chase and the expand action in compact mode', () => {
  const html = renderToStaticMarkup(
    createElement(StickyScoreboard, {
      visible: true,
      inline: true,
      matchStatus: 'live',
      connectionStatus: 'live',
      battingTeam: 'Australia',
      runs: 120,
      wickets: 3,
      overs: '14.0',
      opponent: 'IND 161/5',
      currentRunRate: 8.57,
      situationText: 'Need 42 off 36',
      moment: null,
      onReturnToTop: () => {},
    }),
  );
  for (const text of [
    'AUS 120/3',
    'IND 161/5',
    'Need 42 off 36',
    'Expand scoreboard',
    'Last six deliveries',
  ])
    expect(html).toContain(text);
});
