import type {
  InningsHighlight,
  InningsOverMomentum,
  InningsSummariesResponse,
  InningsSummaryStatistics,
  PublicInningsSummary,
} from '../types/inningsSummary';
import { ApiError, apiRequest } from './api';

const VALID_STATUSES = new Set(['pending', 'processing', 'ready', 'fallback']);
const VALID_CATEGORIES = new Set([
  'batting',
  'bowling',
  'partnership',
  'momentum',
  'result',
  'observation',
]);

function isFiniteNonNeg(val: unknown): val is number {
  return typeof val === 'number' && Number.isSafeInteger(val) && val >= 0;
}

function validateHighlight(raw: unknown): InningsHighlight | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Record<string, unknown>;
  if (
    typeof h.id !== 'string' ||
    typeof h.type !== 'string' ||
    typeof h.category !== 'string' ||
    !VALID_CATEGORIES.has(h.category) ||
    typeof h.title !== 'string' ||
    typeof h.description !== 'string'
  ) {
    return null;
  }
  const pm = h.primaryMetric as Record<string, unknown> | undefined;
  if (!pm || typeof pm.label !== 'string' || typeof pm.value !== 'string') {
    return null;
  }
  const sec = Array.isArray(h.secondaryMetrics)
    ? h.secondaryMetrics.filter(
        (m): m is { label: string; value: string } =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof (m as { label?: unknown }).label === 'string' &&
          typeof (m as { value?: unknown }).value === 'string',
      )
    : [];

  return {
    id: h.id,
    type: h.type,
    category: h.category as InningsHighlight['category'],
    title: h.title,
    description: h.description,
    primaryMetric: { label: pm.label, value: pm.value },
    secondaryMetrics: sec,
    playerIds: Array.isArray(h.playerIds)
      ? h.playerIds.filter((p): p is string => typeof p === 'string')
      : [],
    ...(typeof h.startSeq === 'number' ? { startSeq: h.startSeq } : {}),
    ...(typeof h.endSeq === 'number' ? { endSeq: h.endSeq } : {}),
    ...(typeof h.overNumber === 'number' ? { overNumber: h.overNumber } : {}),
    evidenceRefs: Array.isArray(h.evidenceRefs)
      ? h.evidenceRefs.filter((r): r is string => typeof r === 'string')
      : [],
  };
}

function validateStatistics(raw: unknown): InningsSummaryStatistics | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (
    typeof s.matchId !== 'string' ||
    typeof s.cycleNumber !== 'number' ||
    (s.innings !== 1 && s.innings !== 2) ||
    typeof s.battingTeam !== 'string' ||
    typeof s.bowlingTeam !== 'string' ||
    !isFiniteNonNeg(s.runs) ||
    !isFiniteNonNeg(s.wickets) ||
    !isFiniteNonNeg(s.legalBalls) ||
    typeof s.overs !== 'string' ||
    typeof s.runRate !== 'string' ||
    !isFiniteNonNeg(s.fours) || !isFiniteNonNeg(s.sixes) || !isFiniteNonNeg(s.dotBalls) ||
    !s.extras || typeof s.extras !== 'object' || !('total' in s.extras) || !isFiniteNonNeg(s.extras.total) ||
    (s.result !== null && (!s.result || typeof s.result !== 'object' ||
      !('description' in s.result) || typeof s.result.description !== 'string')) ||
    !Array.isArray(s.phases) || s.phases.length > 3 ||
    !s.phases.every(p => p && ['powerplay', 'middle', 'death'].includes(p.phase) &&
      typeof p.label === 'string' && typeof p.oversRange === 'string' &&
      typeof p.runRate === 'string' && isFiniteNonNeg(p.runs) && isFiniteNonNeg(p.wickets) &&
      isFiniteNonNeg(p.legalBalls) && isFiniteNonNeg(p.boundaries))
  ) {
    return null;
  }
  return raw as InningsSummaryStatistics;
}

function validateMomentum(raw: unknown): readonly InningsOverMomentum[] | null {
  if (!Array.isArray(raw)) return null;
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const o = item as Record<string, unknown>;
    if (
      !isFiniteNonNeg(o.overNumber) || o.overNumber < 1 || o.overNumber > 20 ||
      !isFiniteNonNeg(o.cumulativeRuns) || !isFiniteNonNeg(o.cumulativeWickets) ||
      typeof o.isCompleted !== 'boolean' ||
      !isFiniteNonNeg(o.runs) ||
      !isFiniteNonNeg(o.wickets) ||
      !isFiniteNonNeg(o.legalBalls) ||
      !Array.isArray(o.deliveries) || !o.deliveries.every(d =>
        d && isFiniteNonNeg(d.seq) && typeof d.marker === 'string' && typeof d.label === 'string' &&
        isFiniteNonNeg(d.totalRuns) && typeof d.isLegal === 'boolean' &&
        typeof d.isBoundary === 'boolean' && typeof d.isWicket === 'boolean')
    ) {
      return null;
    }
  }
  return raw as InningsOverMomentum[];
}

export function validatePublicInningsSummary(raw: unknown): PublicInningsSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (s.innings !== 1 && s.innings !== 2) return null;
  if (typeof s.status !== 'string' || !VALID_STATUSES.has(s.status)) return null;
  if (typeof s.battingTeam !== 'string' || typeof s.bowlingTeam !== 'string') return null;
  if (!isFiniteNonNeg(s.startSeq) || !isFiniteNonNeg(s.endSeq) || s.startSeq < 1 || s.startSeq > s.endSeq) return null;

  const isCompleted = s.status === 'ready' || s.status === 'fallback';
  if (!isCompleted) {
    return {
      innings: s.innings,
      status: s.status as PublicInningsSummary['status'],
      source: null,
      battingTeam: s.battingTeam,
      bowlingTeam: s.bowlingTeam,
      startSeq: s.startSeq,
      endSeq: s.endSeq,
      headline: null,
      summary: null,
      highlights: [],
      statistics: null,
      momentum: [],
      generatedAt: null,
    };
  }

  if (s.source !== 'gemini' && s.source !== 'deterministic') return null;
  if (s.status === 'ready' && s.source !== 'gemini') return null;
  if (s.status === 'fallback' && s.source !== 'deterministic') return null;
  if (typeof s.headline !== 'string' || s.headline.trim().length === 0) return null;
  if (typeof s.summary !== 'string' || s.summary.trim().length === 0) return null;
  if (!Array.isArray(s.highlights) || s.highlights.length !== 3) return null;

  const highlights: InningsHighlight[] = [];
  for (const hRaw of s.highlights) {
    const h = validateHighlight(hRaw);
    if (!h || highlights.some(other => other.id === h.id)) return null;
    highlights.push(h);
  }

  const statistics = validateStatistics(s.statistics);
  const momentum = validateMomentum(s.momentum);
  if (!statistics || !momentum || statistics.innings !== s.innings ||
      statistics.startSeq !== s.startSeq || statistics.endSeq !== s.endSeq ||
      statistics.battingTeam !== s.battingTeam || statistics.bowlingTeam !== s.bowlingTeam) return null;

  return {
    innings: s.innings,
    status: s.status as 'ready' | 'fallback',
    source: s.source,
    battingTeam: s.battingTeam,
    bowlingTeam: s.bowlingTeam,
    startSeq: s.startSeq,
    endSeq: s.endSeq,
    headline: s.headline,
    summary: s.summary,
    highlights,
    statistics,
    momentum,
    generatedAt: typeof s.generatedAt === 'string' ? s.generatedAt : null,
  };
}

export function validateInningsSummariesResponse(
  raw: unknown,
  expectedMatchId: string,
): InningsSummariesResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.matchId !== 'string' || obj.matchId !== expectedMatchId) return null;
  if (typeof obj.cycleNumber !== 'number' || !Number.isInteger(obj.cycleNumber) || obj.cycleNumber < 1) {
    return null;
  }
  if (!isFiniteNonNeg(obj.asOfSeq)) return null;
  if (!Array.isArray(obj.summaries)) return null;

  const summaries: PublicInningsSummary[] = [];
  for (const item of obj.summaries) {
    const parsed = validatePublicInningsSummary(item);
    if (!parsed || summaries.some(other => other.innings === parsed.innings) ||
        (parsed.statistics && (parsed.statistics.matchId !== expectedMatchId ||
          parsed.statistics.cycleNumber !== obj.cycleNumber))) return null;
    summaries.push(parsed);
  }

  return {
    matchId: obj.matchId,
    cycleNumber: obj.cycleNumber,
    latestCompletedCycleNumber:
      typeof obj.latestCompletedCycleNumber === 'number' &&
      Number.isInteger(obj.latestCompletedCycleNumber) &&
      obj.latestCompletedCycleNumber > 0
        ? obj.latestCompletedCycleNumber
        : null,
    asOfSeq: obj.asOfSeq,
    summaries,
  };
}

export async function fetchInningsSummaries(
  matchId: string,
  options: { readonly cycleNumber?: number; readonly signal?: AbortSignal } = {},
): Promise<InningsSummariesResponse> {
  const query =
    options.cycleNumber !== undefined ? `?cycleNumber=${encodeURIComponent(String(options.cycleNumber))}` : '';
  const raw = await apiRequest<unknown>(
    `/api/matches/${encodeURIComponent(matchId)}/innings-summaries${query}`,
    {
      method: 'GET',
      signal: options.signal,
      timeoutMs: 10_000,
    },
  );
  const validated = validateInningsSummariesResponse(raw, matchId);
  if (!validated || (options.cycleNumber !== undefined && validated.cycleNumber !== options.cycleNumber)) {
    throw new ApiError({
      kind: 'server',
      status: 502,
      code: 'INVALID_SUMMARY_RESPONSE',
      message: 'Received an unexpected innings recap payload from the server.',
    });
  }
  return validated;
}
