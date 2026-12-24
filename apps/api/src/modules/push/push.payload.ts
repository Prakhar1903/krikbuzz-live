import type { WicketType } from '../cricket/types.js';
import type { WicketPushPayload } from './push.types.js';

function formatWicketType(type: WicketType | null): string {
  switch (type) {
    case 'bowled':
      return 'b';
    case 'lbw':
      return 'lbw';
    case 'caught':
      return 'c';
    default:
      return 'out';
  }
}

export function buildWicketPushPayload(params: {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly seq: number;
  readonly battingTeam: string;
  readonly batterName: string;
  readonly bowlerName: string;
  readonly wicketType: WicketType | null;
  readonly overLabel: string;
  readonly runs: number;
  readonly wickets: number;
}): WicketPushPayload {
  const dismissal = formatWicketType(params.wicketType);
  return {
    type: 'wicket',
    matchId: params.matchId,
    cycleNumber: params.cycleNumber,
    seq: params.seq,
    title: `WICKET! ${params.battingTeam} ${params.runs}/${params.wickets} (${params.overLabel})`,
    body: `${params.batterName} (${dismissal} ${params.bowlerName}) · Simulated match`,
    tag: `krikbuzz-wicket-${params.matchId}-${params.cycleNumber}-${params.seq}`,
    url: '/?tab=live',
    simulated: true,
  };
}
