import { memo } from 'react';
import type { AskEvidenceCard } from '../../types/ask';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'KB';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]!}${parts[parts.length - 1]![0]!}`.toUpperCase();
}

function getTeamAccentClass(sublabel?: string): string {
  if (!sublabel) return 'border-l-[var(--primary)]';
  const lower = sublabel.toLowerCase();
  if (lower.includes('india') || lower === 'ind') return 'border-l-[#155EEF]';
  if (lower.includes('australia') || lower === 'aus') return 'border-l-amber-500';
  return 'border-l-[var(--primary)]';
}

function PlayerEvidenceCard({ card }: { readonly card: AskEvidenceCard }) {
  const primaryStats = card.stats.slice(0, 3);
  const secondaryStats = card.stats.slice(3);
  return (
    <div
      className={`rounded-[12px] border border-[var(--border)] border-l-[3px] ${getTeamAccentClass(card.sublabel)} bg-[var(--surface-muted)] p-3.5`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] font-display text-[12px] font-bold text-[var(--text-primary)]"
          >
            {getInitials(card.label)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
              {card.label}
            </p>
          </div>
        </div>
        {card.sublabel && (
          <span className="shrink-0 text-[11px] font-bold tracking-[0.06em] text-[var(--text-muted)] uppercase">
            {card.sublabel}
          </span>
        )}
      </div>

      {primaryStats.length > 0 && (
        <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-2.5">
          {primaryStats.map((st) => (
            <div key={st.label} className="min-w-0">
              <dd className="font-display text-[20px] leading-tight font-bold text-[var(--text-primary)] tabular-nums">
                {st.value}
              </dd>
              <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase">
                {st.label}
              </dt>
            </div>
          ))}
        </dl>
      )}

      {secondaryStats.length > 0 && (
        <dl className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--border)] pt-2 text-[12px]">
          {secondaryStats.map((st) => (
            <div key={st.label} className="flex items-center gap-1.5">
              <dt className="text-[var(--text-muted)]">{st.label}</dt>
              <dd className="font-semibold text-[var(--text-primary)] tabular-nums">{st.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function TeamEvidenceCard({ card }: { readonly card: AskEvidenceCard }) {
  return (
    <div
      className={`rounded-[12px] border border-[var(--border)] border-l-[3px] ${getTeamAccentClass(card.label)} bg-[var(--surface-muted)] p-3.5`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-[15px] font-bold tracking-[0.03em] text-[var(--text-primary)] uppercase">
          {card.label}
        </p>
        {card.sublabel && (
          <span className="text-[11px] font-semibold text-[var(--text-muted)]">
            {card.sublabel}
          </span>
        )}
      </div>
      {card.stats.length > 0 && (
        <dl className="mt-2.5 grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-2.5">
          {card.stats.map((st) => (
            <div key={st.label} className="min-w-0">
              <dd className="font-display text-[20px] leading-tight font-bold text-[var(--text-primary)] tabular-nums">
                {st.value}
              </dd>
              <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase">
                {st.label}
              </dt>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function ComparisonEvidenceCard({ card }: { readonly card: AskEvidenceCard }) {
  const left = card.stats[0];
  const right = card.stats[1];
  if (!left || !right || card.stats.length !== 2) {
    return <StatEvidenceCard card={card} />;
  }

  return (
    <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] p-3.5">
      <p className="text-center text-[11px] font-bold tracking-[0.08em] text-[var(--text-muted)] uppercase">
        {card.label === `${left.label} vs ${right.label}` ? 'Head to head' : card.label}
      </p>
      <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-center">
        <div className="min-w-0">
          <span
            aria-hidden="true"
            className="mx-auto inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] font-display text-[12px] font-bold text-[var(--text-primary)]"
          >
            {getInitials(left.label)}
          </span>
          <p className="mt-1 truncate text-[12.5px] font-semibold text-[var(--text-secondary)]">
            {left.label}
          </p>
          <p className="mt-0.5 font-display text-[19px] font-bold text-[var(--text-primary)] tabular-nums">
            {left.value}
          </p>
        </div>

        <span className="text-[11px] font-bold tracking-[0.08em] text-[var(--text-muted)] uppercase">
          VS
        </span>

        <div className="min-w-0">
          <span
            aria-hidden="true"
            className="mx-auto inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] font-display text-[12px] font-bold text-[var(--text-primary)]"
          >
            {getInitials(right.label)}
          </span>
          <p className="mt-1 truncate text-[12.5px] font-semibold text-[var(--text-secondary)]">
            {right.label}
          </p>
          <p className="mt-0.5 font-display text-[19px] font-bold text-[var(--text-primary)] tabular-nums">
            {right.value}
          </p>
        </div>
      </div>
    </div>
  );
}

function PartnershipEvidenceCard({ card }: { readonly card: AskEvidenceCard }) {
  const runsStat = card.stats.find((s) => /^runs?$/i.test(s.label));
  const ballsStat = card.stats.find((s) => s.label.toLowerCase().includes('ball'));
  const parts = card.label.split('&').map((p) => p.trim()).filter(Boolean);
  if (!runsStat || card.stats.length > (ballsStat ? 2 : 1)) return <StatEvidenceCard card={card} />;
  const hasTwo = parts.length === 2;

  return (
    <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] p-3.5 text-center">
      <p className="text-[11px] font-bold tracking-[0.08em] text-[var(--text-muted)] uppercase">
        Partnership
      </p>
      {hasTwo ? (
        <div className="mt-2.5 flex items-center justify-center gap-3">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] font-display text-[12px] font-bold text-[var(--text-primary)]">
            {getInitials(parts[0]!)}
          </span>
          <div className="flex flex-1 items-center gap-2 max-w-[160px]">
            <span className="h-[1.5px] flex-1 bg-[var(--border-strong)]" aria-hidden="true" />
            <span className="font-display text-[22px] font-bold text-[var(--text-primary)] tabular-nums">
              {runsStat.value}
            </span>
            <span className="h-[1.5px] flex-1 bg-[var(--border-strong)]" aria-hidden="true" />
          </div>
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] font-display text-[12px] font-bold text-[var(--text-primary)]">
            {getInitials(parts[1]!)}
          </span>
        </div>
      ) : (
        <p className="mt-2 font-display text-[22px] font-bold text-[var(--text-primary)] tabular-nums">
          {runsStat.value} runs
        </p>
      )}
      <p className="mt-1.5 text-[13px] font-semibold text-[var(--text-primary)]">{card.label}</p>
      {ballsStat && (
        <p className="mt-0.5 text-[12px] text-[var(--text-muted)] tabular-nums">
          {ballsStat.value} legal balls
        </p>
      )}
    </div>
  );
}

function DeliveryOrOverCard({ card }: { readonly card: AskEvidenceCard }) {
  return (
    <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase">
          {card.label}
        </p>
        {card.sublabel && (
          <span className="text-[11.5px] text-[var(--text-muted)]">{card.sublabel}</span>
        )}
      </div>
      {card.stats.length > 0 && (
        <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-2 border-t border-[var(--border)] pt-2.5">
          {card.stats.map((st) => (
            <div key={st.label}>
              <dd className="font-display text-[18px] leading-tight font-bold text-[var(--text-primary)] tabular-nums">
                {st.value}
              </dd>
              <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase">
                {st.label}
              </dt>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function StatEvidenceCard({ card }: { readonly card: AskEvidenceCard }) {
  return (
    <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] p-3.5">
      <p className="text-[11px] font-bold tracking-[0.08em] text-[var(--text-muted)] uppercase">
        {card.label}
      </p>
      {card.stats.length > 0 && (
        <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {card.stats.map((st) => (
            <div key={st.label} className="min-w-0">
              <dd className="font-display text-[20px] leading-tight font-bold text-[var(--text-primary)] tabular-nums">
                {st.value}
              </dd>
              <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase">
                {st.label}
              </dt>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export const AskEvidenceRenderer = memo(function AskEvidenceRenderer({
  evidence,
}: {
  readonly evidence: readonly AskEvidenceCard[];
}) {
  if (evidence.length === 0) return null;

  return (
    <div className="mt-2.5 grid min-w-0 grid-cols-1 gap-2.5 [overflow-wrap:anywhere] sm:grid-cols-2">
      {evidence.map((card, idx) => {
        const key = `${card.type}-${card.label}-${idx}`;
        const spanFull = evidence.length === 1 || card.type === 'comparison' || card.type === 'partnership';
        const wrapperClass = spanFull ? 'sm:col-span-2' : '';

        return (
          <div key={key} className={wrapperClass}>
            {card.type === 'player' && <PlayerEvidenceCard card={card} />}
            {card.type === 'team' && <TeamEvidenceCard card={card} />}
            {card.type === 'comparison' && <ComparisonEvidenceCard card={card} />}
            {card.type === 'partnership' && <PartnershipEvidenceCard card={card} />}
            {(card.type === 'delivery' || card.type === 'over') && (
              <DeliveryOrOverCard card={card} />
            )}
            {card.type !== 'player' &&
              card.type !== 'team' &&
              card.type !== 'comparison' &&
              card.type !== 'partnership' &&
              card.type !== 'delivery' &&
              card.type !== 'over' && <StatEvidenceCard card={card} />}
          </div>
        );
      })}
    </div>
  );
});
