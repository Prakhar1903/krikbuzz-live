import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { MatchIntelligenceMark } from './MatchIntelligenceMark';

export interface AskPreviewProps {
  readonly disabled?: boolean;
  readonly onOpenAsk: () => void;
  readonly onSelectQuestion: (question: string) => void;
}

const PREVIEW_QUESTIONS = [
  'Who is the top scorer?',
  'What happened in the last over?',
] as const;

export function AskPreview({
  disabled = false,
  onOpenAsk,
  onSelectQuestion,
}: AskPreviewProps) {
  return (
    <section aria-labelledby="ask-preview-heading" className="surface-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--primary)]/25 bg-[var(--primary-soft)] text-[var(--primary)]">
            <MatchIntelligenceMark size={17} />
          </span>
          <div>
            <h3
              id="ask-preview-heading"
              className="font-display text-[15px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase"
            >
              Ask the Match
            </h3>
            <p className="text-[11.5px] text-[var(--text-muted)]">Curious about the match?</p>
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-1.5">
        {PREVIEW_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={disabled}
            onClick={() => onSelectQuestion(q)}
            className="flex w-full items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-left text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)] disabled:opacity-50"
          >
            <span className="truncate">{q}</span>
            <ArrowUpRight size={13} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onOpenAsk}
        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-[12.5px] font-semibold text-[var(--primary)] hover:bg-[var(--primary-soft)]"
      >
        <span>Open match analysis</span>
        <ArrowRight size={13} aria-hidden="true" />
      </button>
    </section>
  );
}
