export const MAX_T20_LEGAL_BALLS = 120;

export function formatOversFromLegalBalls(legalBalls: number): string {
  if (!Number.isFinite(legalBalls) || legalBalls <= 0) {
    return '0.0';
  }
  const safeBalls = Math.floor(legalBalls);
  const completedOvers = Math.floor(safeBalls / 6);
  const remainder = safeBalls % 6;
  return `${completedOvers}.${remainder}`;
}

export function computeRunRate(runs: number, legalBalls: number): number | null {
  if (!Number.isFinite(runs) || !Number.isFinite(legalBalls) || legalBalls <= 0) {
    return null;
  }
  const rate = (runs * 6) / legalBalls;
  return Number.isFinite(rate) ? Math.round(rate * 100) / 100 : null;
}

export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) {
    return '—';
  }
  return rate.toFixed(2);
}

export function formatScore(runs: number, wickets: number): string {
  if (!Number.isFinite(runs) || !Number.isFinite(wickets)) {
    return '—';
  }
  return `${Math.max(0, Math.floor(runs))}/${Math.max(0, Math.floor(wickets))}`;
}

export function formatChaseEquation(params: {
  readonly battingTeam: string;
  readonly runsRequired: number;
  readonly ballsRemaining: number;
}): string {
  const runs = Math.max(0, Math.floor(params.runsRequired));
  const balls = Math.max(0, Math.floor(params.ballsRemaining));
  const runUnit = runs === 1 ? 'run' : 'runs';
  const ballUnit = balls === 1 ? 'ball' : 'balls';
  return `${params.battingTeam} need ${runs} ${runUnit} from ${balls} ${ballUnit}`;
}

export function formatCompactChase(params: {
  readonly runsRequired: number;
  readonly ballsRemaining: number;
}): string {
  const runs = Math.max(0, Math.floor(params.runsRequired));
  const balls = Math.max(0, Math.floor(params.ballsRemaining));
  return `Need ${runs} off ${balls}`;
}

export function formatPartnershipText(runs: number, balls: number): string {
  const safeRuns = Math.max(0, Math.floor(runs));
  const safeBalls = Math.max(0, Math.floor(balls));
  const runUnit = safeRuns === 1 ? 'run' : 'runs';
  const ballUnit = safeBalls === 1 ? 'ball' : 'balls';
  return `${safeRuns} ${runUnit} from ${safeBalls} ${ballUnit}`;
}
