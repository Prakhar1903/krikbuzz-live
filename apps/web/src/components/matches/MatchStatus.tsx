import type { MatchStatus as MatchStatusType } from '@krikbuzz/shared';
import { CalendarClock, CheckCircle2, Radio } from 'lucide-react';

export interface MatchStatusProps {
  status: MatchStatusType;
  surface?: 'dark' | 'light';
}

export function MatchStatus({ status, surface = 'dark' }: MatchStatusProps) {
  if (status === 'live') {
    return (
      <span
        className={
          surface === 'dark'
            ? 'inline-flex items-center gap-1.5 rounded-[6px] border border-[rgba(225,29,72,0.5)] bg-[rgba(225,29,72,0.22)] px-2.5 py-1 text-[11.5px] font-bold tracking-[0.09em] text-[#ffd4de] uppercase'
            : 'inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-1 text-[11.5px] font-bold tracking-[0.08em] text-[var(--danger)] uppercase'
        }
      >
        <Radio size={12} aria-hidden="true" />
        Live
      </span>
    );
  }

  if (status === 'completed') {
    return (
      <span
        className={
          surface === 'dark'
            ? 'inline-flex items-center gap-1.5 rounded-[6px] border border-white/20 bg-white/10 px-2.5 py-1 text-[11.5px] font-semibold tracking-[0.08em] text-slate-100 uppercase'
            : 'inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--success-border)] bg-[var(--success-soft)] px-2.5 py-1 text-[11.5px] font-semibold tracking-[0.08em] text-[var(--success)] uppercase'
        }
      >
        <CheckCircle2 size={12} aria-hidden="true" />
        Completed
      </span>
    );
  }

  return (
    <span
      className={
        surface === 'dark'
          ? 'inline-flex items-center gap-1.5 rounded-[6px] border border-[rgba(197,246,74,0.34)] bg-[rgba(197,246,74,0.1)] px-2.5 py-1 text-[11.5px] font-semibold tracking-[0.09em] text-[#d9f98b] uppercase'
          : 'inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 py-1 text-[11.5px] font-semibold tracking-[0.07em] text-[var(--text-secondary)] uppercase'
      }
    >
      <CalendarClock size={12} aria-hidden="true" />
      Scheduled
    </span>
  );
}
