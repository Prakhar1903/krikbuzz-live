import type { PublicBall, ScorecardResponse } from '../types/liveMatch';

export type StarterIconKind = 'trophy' | 'trending' | 'target' | 'activity' | 'users' | 'bowling';

export interface StarterQuestion {
  readonly question: string;
  readonly icon: StarterIconKind;
}

export interface ExploreCategory {
  readonly id: string;
  readonly title: string;
  readonly questions: readonly string[];
}

export const EXPLORE_CATEGORIES: readonly ExploreCategory[] = [
  {
    id: 'batting',
    title: 'Batting',
    questions: [
      'Who is the top scorer?',
      'Who has hit the most sixes?',
      'Who has hit the most fours?',
    ],
  },
  {
    id: 'bowling',
    title: 'Bowling',
    questions: [
      'Who has taken the most wickets?',
      'Who is the current bowler?',
      'Who has the best economy rate?',
    ],
  },
  {
    id: 'situation',
    title: 'Match situation',
    questions: [
      'What is the current score?',
      'What is the current run rate?',
      'How many balls are left?',
    ],
  },
  {
    id: 'overs',
    title: 'Recent overs',
    questions: [
      'What happened on the last ball?',
      'How many runs came from the last over?',
      'How many runs came from the last 6 legal balls?',
    ],
  },
  {
    id: 'partnerships',
    title: 'Partnerships',
    questions: [
      'What is the current partnership?',
      'What is the highest partnership so far?',
    ],
  },
  {
    id: 'team',
    title: 'Team stats',
    questions: [
      'How many boundaries have been hit?',
      'How many extras have been conceded?',
    ],
  },
];

export type MatchPhaseKey =
  | 'pre_match'
  | 'completed'
  | 'recent_wicket'
  | 'over_completed'
  | 'chase'
  | 'first_innings';

export function deriveMatchPhaseKey(
  scorecard: ScorecardResponse | null,
  lastBall: PublicBall | null,
): MatchPhaseKey {
  if (!scorecard || scorecard.match.latestSeq === 0) return 'pre_match';
  if (scorecard.match.status === 'completed' || scorecard.result !== null) return 'completed';
  if (lastBall?.isWicket) return 'recent_wicket';
  if (lastBall?.isLegal && lastBall.ball === 6) return 'over_completed';
  if (scorecard.currentInnings?.inningsNumber === 2) return 'chase';
  return 'first_innings';
}

export function getStarterQuestionsForPhase(phase: MatchPhaseKey): readonly StarterQuestion[] {
  switch (phase) {
    case 'pre_match':
      return [
        { question: 'What is the current score?', icon: 'trending' },
        { question: 'Which innings is being played?', icon: 'activity' },
      ];
    case 'completed':
      return [
        { question: 'Who won the match?', icon: 'trophy' },
        { question: 'Who is the top scorer?', icon: 'trophy' },
        { question: 'Who has taken the most wickets?', icon: 'bowling' },
        { question: 'What was the first innings score?', icon: 'trending' },
      ];
    case 'recent_wicket':
      return [
        { question: 'Who got out most recently?', icon: 'activity' },
        { question: 'Who took the last wicket?', icon: 'bowling' },
        { question: 'Who is batting?', icon: 'users' },
        { question: 'What is the current partnership?', icon: 'users' },
      ];
    case 'over_completed':
      return [
        { question: 'How many runs came from the last over?', icon: 'activity' },
        { question: 'Who is the current bowler?', icon: 'bowling' },
        { question: 'Who is the top scorer?', icon: 'trophy' },
        { question: 'What is the current score?', icon: 'trending' },
      ];
    case 'chase':
      return [
        { question: 'How many runs are required?', icon: 'target' },
        { question: 'What is the required run rate?', icon: 'trending' },
        { question: 'How many balls are left?', icon: 'activity' },
        { question: 'Kitne runs chahiye?', icon: 'target' },
      ];
    case 'first_innings':
    default:
      return [
        { question: 'Who is the top scorer?', icon: 'trophy' },
        { question: 'What is the current run rate?', icon: 'trending' },
        { question: 'Who has taken the most wickets?', icon: 'bowling' },
        { question: 'Sabse zyada runs kisne banaye?', icon: 'trophy' },
      ];
  }
}

export function isPlayerFollowUp(question: string): boolean {
  return /\b(his|her|he|she|him|their)\b/i.test(question);
}

export function sanitizeSuggestions(
  suggestions: readonly string[],
  currentQuestion: string,
  hasValidPlayerContext: boolean,
): string[] {
  const normCurrent = currentQuestion.trim().toLowerCase();
  const out: string[] = [];
  const seen = new Set<string>();

  for (const raw of suggestions) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!hasValidPlayerContext && isPlayerFollowUp(trimmed)) {
      continue;
    }
    const lower = trimmed.toLowerCase();
    if (lower === normCurrent || seen.has(lower)) continue;
    seen.add(lower);
    out.push(trimmed);
  }
  return out.slice(0, 4);
}
