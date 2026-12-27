import { useState } from 'react';
import { useCycleWagonHistory } from '../../hooks/useCycleWagonHistory';
import type { PlayerProfileResponse } from '../../types/players';
import { mapWagonShots } from '../../utils/wagonWheel';
import { mapPitchDeliveries } from '../../utils/pitchMap';

export function PlayerForm({ profile }: { profile: PlayerProfileResponse }) {
  const rows = profile.recentForm.matches;
  const [bowling, setBowling] = useState(false);
  const values = rows.map((m) =>
    bowling
      ? m.bowling.didBowl
        ? m.bowling.wickets
        : null
      : m.batting.didBat
        ? m.batting.runs
        : null,
  );
  const max = Math.max(1, ...values.map((n) => n ?? 0));
  if (!rows.length) return null;
  return (
    <div className="rounded-xl bg-[#091831] p-3 text-white">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-300">Oldest → Latest</span>
        <div>
          {['Runs', 'Wickets'].map((label, i) => (
            <button
              key={label}
              aria-pressed={bowling === Boolean(i)}
              onClick={() => setBowling(Boolean(i))}
              className="min-h-10 rounded-lg px-2 font-semibold aria-pressed:bg-white/10 aria-pressed:text-[#c5f64a]"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 flex items-end gap-1">
        {rows.map((r, i) => (
          <div
            key={r.cycleId}
            className="flex min-w-0 flex-1 flex-col items-center gap-1 text-[11px] tabular-nums"
          >
            <span className="sr-only">
              Cycle {r.cycleNumber}, {bowling ? 'wickets' : 'runs'}
            </span>
            {values[i] ?? '–'}
            <div
              className="w-full max-w-8 rounded-t bg-gradient-to-t from-blue-600 to-sky-300 last-of-type:opacity-95"
              style={{
                height: values[i] === null ? 0 : Math.max(2, (64 * (values[i] ?? 0)) / max),
                background: i === rows.length - 1 ? '#c5f64a' : undefined,
              }}
            />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-slate-300">
        Cycles {rows[0]?.cycleNumber}–{rows.at(-1)?.cycleNumber} · Dash = did not{' '}
        {bowling ? 'bowl' : 'bat'}
      </p>
    </div>
  );
}

export function PlayerTracking({
  playerId,
  ...source
}: Parameters<typeof useCycleWagonHistory>[0] & { playerId: string }) {
  const { history, retry } = useCycleWagonHistory(source);
  const balls = history.balls.filter((b) => b.cycleId === source.cycleId);
  const shots = mapWagonShots(balls.filter((b) => b.batterId === playerId));
  const pitch = mapPitchDeliveries(balls.filter((b) => b.bowlerId === playerId));
  return (
    <section aria-label="Player tracking" className="space-y-2">
      <h3 className="text-xs uppercase font-bold tracking-widest text-[var(--text-muted)]">
        This match · Simulated tracking
      </h3>
      {history.loading && !history.loaded ? (
        <p role="status">Loading maps…</p>
      ) : (
        <>
          {(!history.complete || history.error) && (
            <button className="min-h-11 text-sm" onClick={retry}>
              Partial history · Retry
            </button>
          )}
          <div className="grid grid-cols-2 gap-2 text-center text-xs text-white">
            <div className="rounded-xl bg-[#092533] py-3">
              <b>Wagon wheel</b>
              <svg
                viewBox="25 5 590 590"
                role="img"
                aria-label={shots.length + ' scoring shots'}
                className="w-full"
              >
                <circle cx="320" cy="300" r="224" fill="#164745" stroke="#8cbdba" strokeWidth="4" />
                <circle
                  cx="320"
                  cy="300"
                  r="98"
                  fill="none"
                  stroke="#80b3ae"
                  strokeDasharray="9 8"
                  strokeWidth="3"
                />
                <rect x="303" y="258" width="34" height="84" fill="#b99c6e" />
                {shots.map((s) => (
                  <line
                    key={s.ball.seq}
                    x1="320"
                    y1="300"
                    x2={s.x}
                    y2={s.y}
                    stroke={s.ball.boundary ? '#c5f64a' : '#7dd3fc'}
                    strokeWidth="6"
                    strokeLinecap="round"
                  >
                    <title>
                      {s.ball.label} · {s.ball.runsOffBat} runs
                    </title>
                  </line>
                ))}
              </svg>
              {shots.length} scoring {shots.length === 1 ? 'shot' : 'shots'}
            </div>
            <div className="rounded-xl bg-[#091831] py-3">
              <b>Pitch map</b>
              <svg
                viewBox="-12 0 600 600"
                role="img"
                aria-label={pitch.length + ' deliveries bowled'}
                className="w-full"
              >
                <rect
                  x="92"
                  y="44"
                  width="392"
                  height="488"
                  fill="#685743"
                  stroke="#d8c4ab"
                  strokeWidth="4"
                />
                <path
                  d="M288 44V532M92 180H484M92 360H484"
                  stroke="#cfbfa9"
                  strokeWidth="3"
                  strokeDasharray="9 8"
                />
                {pitch.map((p) => (
                  <circle
                    key={p.ball.seq}
                    cx={p.x}
                    cy={p.y}
                    r="12"
                    stroke="#102842"
                    strokeWidth="3"
                    fill={p.ball.isWicket ? '#ff827e' : '#7dd3fc'}
                  >
                    <title>
                      {p.ball.label} · {p.length}
                    </title>
                  </circle>
                ))}
              </svg>
              {pitch.length} {pitch.length === 1 ? 'ball' : 'balls'} bowled
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)]">
            Lime marks boundaries · Coral marks wickets
          </p>
        </>
      )}
    </section>
  );
}
