import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MatchDetails, type MatchDetailsProps } from '../src/components/matches/MatchDetails';

function renderSquads(name: unknown) {
  return renderToStaticMarkup(
    createElement(MatchDetails, {
      match: {
        id: 'demo',
        teamA: 'India',
        teamB: 'Australia',
        status: 'live',
        format: 'T20',
        venue: 'Mumbai',
      },
      currentInnings: {
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        battingScorecard: [{ playerId: 'IND-01', name }],
        bowlingScorecard: [{ playerId: 'AUS-06', name: 'Lachlan Reid' }],
      } as unknown as NonNullable<MatchDetailsProps['currentInnings']>,
      showSquads: true,
      onSelectPlayer: () => {},
    }),
  );
}

it('renders both squads with initials and player buttons', () => {
  const html = renderSquads('Aarav Kulkarni');
  expect(html).toContain('>AK</span>');
  expect(html).toContain('>LR</span>');
  expect(html).toContain('>Aarav Kulkarni</button>');
  expect(html).toContain('>Lachlan Reid</button>');
});

it('uses the player ID when a scorecard name is malformed', () => {
  expect(renderSquads({ name: 'invalid' })).toContain('>IND-01</button>');
});
