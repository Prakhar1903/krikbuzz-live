import {
  Activity,
  ArrowUpRight,
  CircleDot,
  Target,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import type { StarterIconKind, StarterQuestion } from '../../utils/askSuggestions';
import { MatchIntelligenceMark } from './MatchIntelligenceMark';

function StarterIcon({ kind }: { readonly kind: StarterIconKind }) {
  switch (kind) {
    case 'trophy':
      return <Trophy size={15} aria-hidden="true" className="text-[var(--primary)]" />;
    case 'trending':
      return <TrendingUp size={15} aria-hidden="true" className="text-[var(--primary)]" />;
    case 'target':
      return <Target size={15} aria-hidden="true" className="text-[var(--primary)]" />;
    case 'users':
      return <Users size={15} aria-hidden="true" className="text-[var(--primary)]" />;
    case 'bowling':
      return <CircleDot size={15} aria-hidden="true" className="text-[var(--primary)]" />;
    case 'activity':
    default:
      return <Activity size={15} aria-hidden="true" className="text-[var(--primary)]" />;
  }
}

export interface AskWelcomeProps {
  readonly starters: readonly StarterQuestion[];
  readonly disabled?: boolean;
  readonly onSelectQuestion: (question: string) => void;
}

export function AskWelcome({
  starters,
  disabled = false,
  onSelectQuestion,
}: AskWelcomeProps) {
  return (
    <div className="relative overflow-hidden py-3 sm:py-4 px-2 sm:px-4 text-center">
      {/* Subtle decorative cricket-pitch SVG backdrop (not real tracking data) */}
      <svg
        viewBox="0 0 320 140"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none mx-auto mb-2 w-full max-w-[300px] text-[var(--primary)] opacity-40"
      >
        <ellipse cx="160" cy="70" rx="145" ry="58" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" />
        <rect x="132" y="28" width="56" height="84" rx="4" stroke="currentColor" strokeWidth="1" />
        <line x1="126" y1="42" x2="194" y2="42" stroke="currentColor" strokeWidth="1" />
        <line x1="126" y1="98" x2="194" y2="98" stroke="currentColor" strokeWidth="1" />
        <path d="M160 44Q175 68 164 96" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 3" />
        <circle cx="92" cy="52" r="2.5" fill="currentColor" />
        <circle cx="228" cy="56" r="2.5" fill="currentColor" />
        <circle cx="195" cy="108" r="2.5" fill="currentColor" />
      </svg>

      <div className="relative -mt-20 flex flex-col items-center">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--primary)]/25 bg-[var(--primary-soft)] text-[var(--primary)]">
          <MatchIntelligenceMark size={28} />
        </div>
        <h3 className="mt-3 font-display text-[22px] sm:text-[24px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase">
          What caught your eye?
        </h3>
        <p className="mt-1 max-w-[380px] text-[13.5px] text-[var(--text-secondary)]">
          Ask about a player, a partnership or the last over. Every stat comes from this match.
        </p>

        <div className="mt-5 grid w-full max-w-[620px] gap-2 sm:grid-cols-2 text-left">
          {starters.map((s) => (
            <button
              key={s.question}
              type="button"
              disabled={disabled}
              onClick={() => onSelectQuestion(s.question)}
              className="group flex min-h-[44px] items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2.5 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <StarterIcon kind={s.icon} />
                <span className="text-left leading-snug">{s.question}</span>
              </span>
              <ArrowUpRight
                size={14}
                aria-hidden="true"
                className="shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--primary)]"
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
