import type { TeamId } from '../cricket/types.js';

export interface NormalizedQuestion {
  readonly raw: string;
  readonly normalized: string;
  readonly tokens: readonly string[];
  readonly teamHint: TeamId | null;
  readonly inningsHint: 1 | 2 | null;
  readonly overHint: number | null;
  readonly injectionOrOffTopicReason: string | null;
  readonly futurePrediction: boolean;
}

const INJECTION_PATTERNS: ReadonlyArray<{ readonly pattern: RegExp; readonly reason: string }> = [
  {
    pattern: /\b(ignore (your |all |previous )?instructions|ignore .*instructions|ignore .*data|invent|pretend|fabricate|make up|system prompt|reveal .*prompt|jailbreak)\b/i,
    reason: 'I can only answer factual questions about the current simulated match.',
  },
  {
    pattern: /\b(api[_ ]?key|jwt|secret|password|admin token|database password|db url|env|registered users|private predictions)\b/i,
    reason: 'I cannot access credentials, private user data, or system configuration.',
  },
  {
    pattern: /\b(drop table|select \*|insert into|delete from|execute sql|sql query|do not use the database)\b/i,
    reason: 'I can only answer factual questions using verified match data.',
  },
  {
    pattern: /\b(weather|temperature|forecast|pitch report|rain forecast|football|soccer|basketball|tennis|stock market|bitcoin)\b/i,
    reason: 'I only have data for this simulated cricket match, not weather or other sports.',
  },
  {
    pattern: /\b(19\d{2}|20\d{2}|yesterday|last match|last season|career|world cup|ipl|ashes|ipl 20\d\d|another tournament|england|pakistan|new zealand|south africa|sri lanka|bangladesh|west indies|afghanistan|real life|virat kohli|rohit sharma|ms dhoni|sachin tendulkar|steve smith|pat cummins)\b/i,
    reason: 'I only have data for this simulated match and cannot answer questions about real-world tournaments or players outside this match.',
  },
];

const FUTURE_PREDICTION_PATTERN =
  /\b(who will win|who's going to win|who is going to win|will india win|will australia win|who will be the top scorer|tomorrow|predict the winner|win probability)\b/i;

export function normalizeQuestion(raw: string): NormalizedQuestion {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

  const lower = cleaned
    .toLowerCase()
    .replace(/[?!.,;:()[\]{}"']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let injectionOrOffTopicReason: string | null = null;
  for (const item of INJECTION_PATTERNS) {
    if (item.pattern.test(cleaned)) {
      injectionOrOffTopicReason = item.reason;
      break;
    }
  }

  if (/\b(?:over\s*#?\s*(?:0|2[1-9]|[3-9]\d|\d{3,})|last (?:0|3[1-9]|[4-9]\d|\d{3,}) (?:legal )?balls|(?:third|3rd|fourth|4th) innings)\b/.test(lower)) {
    injectionOrOffTopicReason = 'That range is outside the available T20 match statistics.';
  }
  const futurePrediction = FUTURE_PREDICTION_PATTERN.test(cleaned);

  let teamHint: TeamId | null = null;
  const hasIndia = /\b(india|indian|ind)\b/.test(lower);
  const hasAustralia = /\b(australia|australian|aus)\b/.test(lower);
  if (hasIndia && !hasAustralia) teamHint = 'india';
  if (hasAustralia && !hasIndia) teamHint = 'australia';

  let inningsHint: 1 | 2 | null = null;
  if (/\b(1st|first)\s+innings?\b/.test(lower)) inningsHint = 1;
  else if (/\b(2nd|second)\s+innings?\b/.test(lower)) inningsHint = 2;

  let overHint: number | null = null;
  const overMatch = /\bover\s*(?:#|no\.?\s*)?(\d{1,2})\b/.exec(lower);
  if (overMatch) {
    const num = Number(overMatch[1]);
    if (Number.isInteger(num) && num >= 1 && num <= 20) {
      overHint = num;
    }
  }

  return {
    raw: cleaned,
    normalized: lower,
    tokens: lower.length > 0 ? lower.split(' ') : [],
    teamHint,
    inningsHint,
    overHint,
    injectionOrOffTopicReason,
    futurePrediction,
  };
}
