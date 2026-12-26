import {
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Tag,
  Users,
} from 'lucide-react';
import { PRESET_CAMERAS, type PresetId, type CameraCommand } from '../../../utils/stadiumPresets';
import type { PublicBall } from '../../../types/liveMatch';

export function StadiumControls({
  command,
  send,
  expanded,
  toggle,
  showPlayers,
  onTogglePlayers,
  showLabels,
  onToggleLabels,
  replayDeliveries,
  replayBall,
  replayPaused,
  replayRate,
  onStartReplay,
  onTogglePause,
  onResetReplay,
  onToggleRate,
  onReturnToLive,
}: {
  command: CameraCommand;
  send: (c: CameraCommand) => void;
  expanded: boolean;
  toggle: () => void;
  showPlayers: boolean;
  onTogglePlayers: () => void;
  showLabels: boolean;
  onToggleLabels: () => void;
  replayDeliveries: readonly PublicBall[];
  replayBall: PublicBall | null;
  replayPaused: boolean;
  replayRate: 0.5 | 1;
  onStartReplay: (ball: PublicBall) => void;
  onTogglePause: () => void;
  onResetReplay: () => void;
  onToggleRate: () => void;
  onReturnToLive: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 bg-[#081428] p-2 text-white">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Camera angle" className="grid grid-cols-4 w-full sm:w-auto gap-1">
          {(Object.keys(PRESET_CAMERAS) as PresetId[]).map((id) => (
            <button
              key={id}
              type="button"
              className="rounded-lg min-h-11 text-[11px] font-semibold sm:px-3 sm:text-xs hover:bg-white/10 aria-pressed:bg-[#c6fa48] aria-pressed:text-[#061529]"
              aria-pressed={command.preset === id}
              onClick={() => send({ preset: id, action: 'preset' })}
            >
              {PRESET_CAMERAS[id].label}
            </button>
          ))}
        </div>
        <span className="text-xs px-1 text-slate-300 sm:hidden">Drag to orbit</span>
        <div className="flex flex-nowrap max-w-full overflow-x-auto items-center gap-1">
          {!replayBall && replayDeliveries.length > 0 && (
            <button
              type="button"
              onClick={() => onStartReplay(replayDeliveries[0]!)}
              className="rounded-lg min-h-11 px-3 text-xs font-semibold bg-white/10 hover:bg-white/20 text-amber-300"
            >
              Replay
            </button>
          )}
          <button
            type="button"
            title={showPlayers ? 'Hide players' : 'Show players'}
            aria-label="Toggle players"
            aria-pressed={showPlayers}
            onClick={onTogglePlayers}
            className="grid size-11 shrink-0 place-items-center rounded-lg bg-white/5 hover:bg-white/15 aria-pressed:bg-[#c6fa48]/20 aria-pressed:text-[#c6fa48]"
          >
            <Users size={17} />
          </button>
          <button
            type="button"
            title={showLabels ? 'Hide labels' : 'Show labels'}
            aria-label="Toggle player labels"
            aria-pressed={showLabels}
            onClick={onToggleLabels}
            className="grid size-11 shrink-0 place-items-center rounded-lg bg-white/5 hover:bg-white/15 aria-pressed:bg-[#c6fa48]/20 aria-pressed:text-[#c6fa48]"
          >
            <Tag size={17} />
          </button>
          {(
            [
              ['out', 'Zoom out', Minus],
              ['in', 'Zoom in', Plus],
              ['preset', 'Reset camera', RotateCcw],
              ['expand', expanded ? 'Exit fullscreen' : 'Fullscreen', expanded ? Minimize2 : Maximize2],
            ] as const
          ).map(([action, label, Icon]) => (
            <button
              type="button"
              key={action}
              title={label}
              aria-label={label}
              onClick={() => (action === 'expand' ? toggle() : send({ preset: command.preset, action }))}
              className="grid size-11 shrink-0 place-items-center rounded-lg bg-white/5 hover:bg-white/15"
            >
              <Icon size={17} />
            </button>
          ))}
        </div>
      </div>

      {replayBall && (
        <div
          role="region"
          aria-label="Replay controls"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold uppercase tracking-wider text-amber-300">Recent replay</span>
            <label className="sr-only" htmlFor="stadium-replay-select">
              Select a recent delivery to replay
            </label>
            <select
              id="stadium-replay-select"
              value={replayBall.seq}
              onChange={(e) => {
                const found = replayDeliveries.find((d) => d.seq === Number(e.target.value));
                if (found) onStartReplay(found);
              }}
              className="min-h-9 rounded-md border border-white/15 bg-[#040f21] px-2 text-xs text-white"
            >
              {replayDeliveries.map((d) => (
                <option key={d.seq} value={d.seq}>
                  {d.label} ·{' '}
                  {d.isWicket
                    ? 'WICKET'
                    : d.boundary
                      ? `${d.boundary}`
                      : `${d.totalRuns} run${d.totalRuns === 1 ? '' : 's'}`}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onTogglePause}
              aria-label={replayPaused ? 'Play replay' : 'Pause replay'}
              className="inline-flex min-h-9 items-center gap-1 rounded-md bg-white/10 px-2.5 font-medium hover:bg-white/20"
            >
              {replayPaused ? <Play size={14} /> : <Pause size={14} />}
              {replayPaused ? 'Play' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={onResetReplay}
              aria-label="Reset replay"
              className="inline-flex min-h-9 items-center gap-1 rounded-md bg-white/10 px-2.5 font-medium hover:bg-white/20"
            >
              <RotateCcw size={14} />
              Reset
            </button>
            <button
              type="button"
              onClick={onToggleRate}
              aria-pressed={replayRate === 0.5}
              className="min-h-9 rounded-md bg-white/10 px-2.5 font-semibold hover:bg-white/20 aria-pressed:bg-[#c6fa48] aria-pressed:text-[#061529]"
            >
              0.5×
            </button>
            <button
              type="button"
              onClick={onReturnToLive}
              className="inline-flex min-h-9 items-center gap-1 rounded-md bg-[#c6fa48] px-3 font-semibold text-[#061529] hover:brightness-95"
            >
              <Radio size={14} />
              Return to live
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
