import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Sparkles,
  Tag,
  Users,
  Video,
} from 'lucide-react';
import { PRESET_CAMERAS, type PresetId, type CameraCommand } from '../../../utils/stadiumPresets';
import type { StadiumHighlightMoment } from '../../../utils/stadiumHighlights';
import type { PublicBall } from '../../../types/liveMatch';

export function StadiumControls({
  reducedMotion,
  command,
  send,
  expanded,
  toggle,
  directorEnabled,
  onToggleDirector,
  highlightsOpen,
  onToggleHighlights,
  highlights,
  activeHighlightIndex,
  onSelectHighlight,
  onPlayHighlights,
  finished,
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
  reducedMotion: boolean;
  command: CameraCommand;
  send: (c: CameraCommand) => void;
  expanded: boolean;
  toggle: () => void;
  directorEnabled: boolean;
  onToggleDirector: () => void;
  highlightsOpen: boolean;
  onToggleHighlights: () => void;
  highlights: readonly StadiumHighlightMoment[];
  activeHighlightIndex: number | null;
  finished: boolean;
  onPlayHighlights: () => void;
  onSelectHighlight: (index: number) => void;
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
        <div
          role="group"
          aria-label="Camera angle"
          className="grid grid-cols-4 w-full sm:w-auto gap-1"
        >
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
        <div className="flex flex-wrap items-center gap-1">
          {!reducedMotion && (
            <button
              type="button"
              title="Auto-direct broadcast camera"
              aria-label="Toggle broadcast director"
              aria-pressed={directorEnabled}
              onClick={onToggleDirector}
              className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-white/5 px-2.5 text-xs font-semibold hover:bg-white/15 aria-pressed:bg-[#c6fa48] aria-pressed:text-[#061529]"
            >
              <Video size={14} aria-hidden="true" />
              <span>Director</span>
            </button>
          )}
          <button
            type="button"
            title="Match highlights"
            aria-label="Toggle match highlights"
            aria-pressed={highlightsOpen}
            disabled={highlights.length === 0}
            onClick={onToggleHighlights}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-white/5 px-2.5 text-xs font-semibold hover:bg-white/15 disabled:opacity-40 aria-pressed:bg-[#c6fa48]/20 aria-pressed:text-[#c6fa48]"
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Highlights ({highlights.length})</span>
          </button>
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
              [
                'expand',
                expanded ? 'Exit fullscreen' : 'Fullscreen',
                expanded ? Minimize2 : Maximize2,
              ],
            ] as const
          ).map(([action, label, Icon]) => (
            <button
              type="button"
              key={action}
              title={label}
              aria-label={label}
              onClick={() =>
                action === 'expand' ? toggle() : send({ preset: command.preset, action })
              }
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
            <span className="font-semibold uppercase tracking-wider text-amber-300">
              Recent replay
            </span>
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
            {reducedMotion ? (
              <span>Static replay · Reduced motion</span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={finished ? onResetReplay : onTogglePause}
                  aria-label={
                    finished ? 'Replay again' : replayPaused ? 'Play replay' : 'Pause replay'
                  }
                  className="inline-flex min-h-9 items-center gap-1 rounded-md bg-white/10 px-2.5 font-medium hover:bg-white/20"
                >
                  {finished || replayPaused ? <Play size={14} /> : <Pause size={14} />}
                  {finished ? 'Again' : replayPaused ? 'Play' : 'Pause'}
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
              </>
            )}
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

      {highlightsOpen && highlights.length > 0 && (
        <div
          role="region"
          aria-label="Match highlights playlist"
          className="flex flex-col gap-2 rounded-lg border border-white/15 bg-[#040f21]/90 p-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold uppercase tracking-wider text-[#c6fa48]">
              Match highlights ({highlights.length})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onPlayHighlights}
                className="inline-flex min-h-8 items-center gap-1 rounded-md bg-[#c6fa48] px-2.5 font-semibold text-[#061529]"
              >
                <Play size={12} aria-hidden="true" />
                {reducedMotion
                  ? 'First highlight'
                  : activeHighlightIndex !== null
                    ? 'Replay highlights'
                    : 'Play highlights'}
              </button>
              <button
                type="button"
                aria-label="Previous highlight"
                disabled={activeHighlightIndex === null || activeHighlightIndex <= 0}
                onClick={() =>
                  activeHighlightIndex !== null && onSelectHighlight(activeHighlightIndex - 1)
                }
                className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md bg-white/10 disabled:opacity-40"
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next highlight"
                disabled={
                  activeHighlightIndex === null || activeHighlightIndex >= highlights.length - 1
                }
                onClick={() =>
                  activeHighlightIndex !== null && onSelectHighlight(activeHighlightIndex + 1)
                }
                className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md bg-white/10 disabled:opacity-40"
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {highlights.map((item, idx) => (
              <button
                key={item.seq}
                type="button"
                onClick={() => onSelectHighlight(idx)}
                aria-pressed={activeHighlightIndex === idx}
                className={`min-h-8 rounded-md border px-2.5 py-1 text-left transition-colors ${
                  activeHighlightIndex === idx
                    ? 'border-[#c6fa48] bg-[#c6fa48]/15 text-white font-semibold'
                    : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
                }`}
              >
                {item.title} ({item.scoreAfterText})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
