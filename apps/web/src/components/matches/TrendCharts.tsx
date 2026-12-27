import { useState } from 'react';
import type { ManhattanOverBar, WormPoint } from '../../utils/winProbability';
import { getTeamAbbreviation } from '../../utils/format';

export function phaseTotals(bars: readonly ManhattanOverBar[]) {
  return [
    ['Powerplay', 1, 6],
    ['Middle', 7, 15],
    ['Death', 16, 20],
  ].map(([name, start, end]) => {
    const overs = bars.filter(
      (b) => b.displayOver >= Number(start) && b.displayOver <= Number(end),
    );
    return {
      name,
      start,
      end,
      played: overs.length > 0,
      runs: overs.reduce((n, b) => n + b.runs, 0),
      wickets: overs.reduce((n, b) => n + b.wickets, 0),
    };
  });
}

export function OverChart({ bars }: { bars: readonly ManhattanOverBar[] }) {
  const [pin, setPin] = useState<number | null>(null);
  const point = bars.find((b) => b.overNumber === pin) ?? bars.at(-1);
  if (!point) return null;
  const max = Math.max(6, ...bars.map((b) => b.runs));
  return (
    <>
      <div className="my-3 grid grid-cols-3 gap-2">
        {phaseTotals(bars).map((p) => (
          <div key={p.name} className="rounded-xl bg-[var(--surface-muted)] px-2 py-3 text-center">
            <p className="text-xs font-semibold">{p.name}</p>
            <b className="font-display text-2xl">{p.played ? p.runs + '/' + p.wickets : '—'}</b>
            <p className="text-[11px] text-[var(--text-muted)]">
              Ov {p.start}–{p.end}
            </p>
          </div>
        ))}
      </div>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-1 text-xs">
        <span>
          Over {point.displayOver} · {point.runs} runs · {point.wickets} wkts{' '}
          {point.isPartial ? '· Partial' : ''}
        </span>
        {pin !== null && (
          <button className="text-[var(--primary)] font-semibold" onClick={() => setPin(null)}>
            Latest
          </button>
        )}
      </div>
      <div className="grid grid-cols-10 gap-0.5 sm:grid-cols-[repeat(20,minmax(0,1fr))]">
        {bars.map((b) => (
          <button
            key={b.overNumber}
            aria-label={`Over ${b.displayOver}, ${b.runs} runs, ${b.wickets} wickets`}
            aria-pressed={b === point}
            onClick={() => setPin(b.overNumber)}
            className="flex h-32 flex-col items-center justify-end gap-1 rounded-md text-[11px] tabular-nums hover:bg-[var(--surface-muted)] aria-pressed:bg-[var(--primary-soft)]"
          >
            <strong>{b.runs}</strong>
            <span
              style={{ height: Math.max(2, Math.round((76 * b.runs) / max)) }}
              className={`w-3/5 max-w-7 rounded-t ${b.wickets ? 'bg-rose-500' : 'bg-[var(--primary)]'} ${b.isPartial ? 'opacity-60' : ''}`}
            />
            <span className="text-[var(--text-secondary)]">{b.displayOver}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-[var(--text-secondary)]">
        Runs by over · <span className="text-rose-500">●</span> Wicket over
      </p>
    </>
  );
}

export function RunChart({ series, teams }: { series: readonly WormPoint[][]; teams: string[] }) {
  const [pin, setPin] = useState<number | null>(null);
  const maxBall = Math.max(...series.map((s) => s.at(-1)?.legalBalls ?? 0));
  const cursor = Math.min(maxBall, pin ?? maxBall);
  const top = Math.ceil(Math.max(40, ...series.flatMap((s) => s.map((p) => p.runs))) / 40) * 40;
  const x = (n: number) => 40 + (n * 540) / 120;
  const y = (n: number) => 198 - (180 * n) / top;
  const colors = ['#48c7ff', '#c5f64a'];
  const values = series.map(
    (s) => s.find((p) => p.legalBalls === cursor) ?? (pin === null ? s.at(-1) : undefined),
  );
  return (
    <div className="mt-3 rounded-xl bg-[#071429] p-3 text-white">
      <div className="flex flex-wrap justify-between gap-2 text-xs">
        {values.map((p, i) => (
          <span key={i} style={{ color: colors[i] }}>
            {getTeamAbbreviation(teams[i]!)} ·{' '}
            {p && (series[i]!.length > 1 || p.runs > 0 || p.wickets > 0)
              ? `${p.runs}/${p.wickets} (${Math.floor(p.legalBalls / 6)}.${p.legalBalls % 6})`
              : '—'}
          </span>
        ))}
      </div>
      <svg
        viewBox="-18 0 620 239"
        role="img"
        aria-label="Cumulative runs by over, dots mark wickets"
        className="mt-2 w-full"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPin(
            Math.max(
              0,
              Math.min(maxBall, Math.round((((e.clientX - r.left) * 620) / r.width - 58) / 4.5)),
            ),
          );
        }}
      >
        {[0, top / 2, top].map((n) => (
          <g key={n}>
            <text
              x="33"
              textAnchor="end"
              y={y(n) + 6}
              className="text-[24px] sm:text-[16px]"
              fill="#bbcee4"
            >
              {n}
            </text>
            <path d={`M40 ${y(n)}h540`} stroke="#33455c" strokeDasharray="5 5" />
          </g>
        ))}
        {[0, 5, 10, 15, 20].map((n) => (
          <text
            key={n}
            x={x(n * 6)}
            y="226"
            className="text-[24px] sm:text-[16px]"
            textAnchor="middle"
            fill="#bbcee4"
          >
            {n}
          </text>
        ))}
        {series.map((s, i) => (
          <g key={i} fill={colors[i]}>
            <polyline
              fill="none"
              stroke={colors[i]}
              strokeWidth={3}
              points={s.map((p) => x(p.legalBalls) + ',' + y(p.runs)).join(' ')}
            />
            {s.map((p, k) =>
              p.wickets > (s[k - 1]?.wickets ?? 0) ? (
                <circle key={k} cx={x(p.legalBalls)} cy={y(p.runs)} r="4" stroke="#071429" />
              ) : null,
            )}
            {values[i] && (s.length > 1 || values[i].runs > 0 || values[i].wickets > 0) && (
              <circle cx={x(values[i].legalBalls)} cy={y(values[i].runs)} r="6" stroke="white" />
            )}
          </g>
        ))}
        {pin !== null && <path d={`M${x(cursor)} 18v180`} stroke="white" strokeDasharray="4 4" />}
      </svg>
      <input
        className="h-10 w-full accent-sky-400"
        type="range"
        min={0}
        max={maxBall}
        aria-valuetext={Math.floor(cursor / 6) + '.' + (cursor % 6) + ' overs'}
        value={cursor}
        disabled={!maxBall}
        aria-label="Compare at legal ball"
        onChange={(e) => setPin(e.currentTarget.valueAsNumber)}
      />
      <div className="flex items-center justify-between text-xs text-slate-300">
        <span>Overs · Dots mark wickets</span>
        <button
          className="min-h-10 font-semibold text-sky-300"
          disabled={pin === null}
          onClick={() => setPin(null)}
        >
          {pin === null ? 'Latest scores' : 'Return to latest'}
        </button>
      </div>
    </div>
  );
}
