import { describe, expect, it } from 'vitest';
import type { PublicBall } from '../src/types/liveMatch';
import {
  buildStadiumHighlights,
  selectDirectorPreset,
} from '../src/utils/stadiumHighlights';

describe('Phase 13 Stadium Director and Highlights', () => {
  it('selects appropriate camera presets for live and replayed deliveries', () => {
    expect(selectDirectorPreset(null, false)).toBe('broadcast');
    expect(selectDirectorPreset({ isWicket: false, boundary: 6, totalRuns: 6 }, false)).toBe('aerial');
    expect(selectDirectorPreset({ isWicket: false, boundary: 4, totalRuns: 4 }, true)).toBe('batter_end');
    expect(selectDirectorPreset({ isWicket: true, boundary: null, totalRuns: 0 }, false)).toBe('bowler_end');
    expect(selectDirectorPreset({ isWicket: false, boundary: null, totalRuns: 1 }, false)).toBe('broadcast');
  });

  it('builds up to 6 distinct chronological highlights without inventing facts', () => {
    const balls = [
      { seq: 1, innings: 1, label: '0.1', batterId: 'IND-01', isWicket: false, boundary: 4, totalRuns: 4, scoreAfter: { runs: 4, wickets: 0 } },
      { seq: 2, innings: 1, label: '0.2', batterId: 'IND-01', isWicket: false, boundary: 6, totalRuns: 6, scoreAfter: { runs: 10, wickets: 0 } },
      { seq: 3, innings: 1, label: '0.3', batterId: 'IND-01', isWicket: true, wicketType: 'bowled', boundary: null, totalRuns: 0, scoreAfter: { runs: 10, wickets: 1 } },
      { seq: 4, innings: 1, label: '0.4', batterId: 'IND-03', isWicket: false, boundary: 4, totalRuns: 4, scoreAfter: { runs: 14, wickets: 1 } },
      { seq: 5, innings: 1, label: '0.5', batterId: 'IND-03', isWicket: false, boundary: 6, totalRuns: 6, scoreAfter: { runs: 20, wickets: 1 } },
      { seq: 6, innings: 1, label: '0.6', batterId: 'IND-03', isWicket: true, wicketType: 'caught', boundary: null, totalRuns: 0, scoreAfter: { runs: 20, wickets: 2 } },
      { seq: 7, innings: 2, label: '0.1', batterId: 'AUS-01', isWicket: false, boundary: 4, totalRuns: 4, scoreAfter: { runs: 4, wickets: 0 } },
    ] as unknown as PublicBall[];

    const names = new Map([['IND-01', 'Aarav Kulkarni'], ['IND-03', 'Kabir Malhotra'], ['AUS-01', 'Liam McAllister']]);
    const list = buildStadiumHighlights(balls, null, names);
    expect(list).toHaveLength(6);
    expect(list.map((m) => m.seq)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(list[1]?.title).toContain('Aarav Kulkarni');
    expect(list[1]?.title).toContain('Wicket (bowled)');
  });
});
