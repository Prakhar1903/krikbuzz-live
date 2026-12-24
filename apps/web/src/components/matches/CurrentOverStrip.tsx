import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { PublicBall } from '../../types/liveMatch';
import { formatFactualCommentary, getDeliveryMarker, type DeliveryTone } from '../../utils/deliveryFormat';

export interface CurrentOverStripProps {
  readonly deliveries: readonly PublicBall[];
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly inningsFinished?: boolean;
  readonly overNumber: number | null;
  readonly lastAnimatedSeq: number | null;
}

const TONE_CLASSES: Record<DeliveryTone, string> = {
  dot: 'border border-white/25 bg-white/5 text-slate-200',
  run: 'border border-white/15 bg-white/15 text-white',
  four: 'border border-sky-400/50 bg-sky-500/85 text-white font-bold',
  six: 'border border-violet-300/60 bg-violet-500/90 text-white font-bold',
  wicket: 'border border-rose-300/60 bg-rose-600 text-white font-bold',
  extra: 'border border-amber-300/50 bg-amber-500/90 text-slate-950 font-bold',
  bye: 'border border-cyan-300/50 bg-cyan-500/20 text-cyan-100 font-semibold',
};

export function CurrentOverStrip({
  deliveries,
  playerNamesById,
  overNumber,
  inningsFinished = false,
  lastAnimatedSeq,
}: CurrentOverStripProps) {
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const detailsId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const latestItemRef = useRef<HTMLDivElement | null>(null);

  const latestSeqInOver = useMemo(
    () => deliveries.reduce((maxSeq, ball) => Math.max(maxSeq, ball.seq), -1),
    [deliveries],
  );

  useEffect(() => {
    // Scroll only the over strip. Vertical page scrolling interrupts chat and commentary.
    const latest = latestItemRef.current;
    const strip = latest?.parentElement;
    if (!latest || !strip || strip.scrollWidth <= strip.clientWidth) return;
    const item = latest.getBoundingClientRect();
    const bounds = strip.getBoundingClientRect();
    if (item.right + 6 > bounds.right) strip.scrollLeft += item.right + 6 - bounds.right;
    else if (item.left - 6 < bounds.left) strip.scrollLeft += item.left - 6 - bounds.left;
  }, [latestSeqInOver, deliveries.length]);

  const selectedBall = useMemo(
    () => deliveries.find((b) => b.seq === selectedSeq) ?? null,
    [deliveries, selectedSeq],
  );

  useEffect(() => {
    if (selectedSeq !== null && !selectedBall) {
      setSelectedSeq(null);
    }
  }, [selectedSeq, selectedBall]);

  useEffect(() => {
    if (selectedSeq === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedSeq(null);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setSelectedSeq(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [selectedSeq]);

  const legalBallsCount = deliveries.filter((d) => d.isLegal).length;
  const remainingLegalSlots = inningsFinished ? 0 : Math.max(0, 6 - legalBallsCount);
  const overRuns = deliveries.reduce((acc, d) => acc + d.totalRuns, 0);

  return (
    <div ref={containerRef} className="relative mt-2.5 border-t border-white/12 pt-2.5 sm:mt-3 sm:pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-semibold tracking-[0.06em] text-slate-300 uppercase">
          <span>{overNumber !== null ? `Over ${overNumber + 1}` : 'This over'}</span>
          <span aria-hidden="true" className="text-white/35">
            •
          </span>
          <span className="tabular-nums text-white">
            {overRuns} {overRuns === 1 ? 'run' : 'runs'}
          </span>
        </div>

        <div
          className="-mx-1.5 flex max-w-[calc(100%+0.75rem)] items-center gap-2 overflow-x-auto px-1.5 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="list"
          aria-label="Current over deliveries"
        >
          {deliveries.map((ball) => {
            const marker = getDeliveryMarker(ball);
            const isLatest = ball.seq === latestSeqInOver;
            const isSelected = selectedSeq === ball.seq;
            const isFresh = lastAnimatedSeq === ball.seq;
            const isWidePill = marker.symbol.length > 2;
            const ringClass = isLatest
              ? 'kb-delivery-latest'
              : isSelected
                ? 'kb-delivery-selected'
                : '';

            return (
              <div
                key={`${ball.matchId}-${ball.seq}`}
                ref={isLatest ? latestItemRef : undefined}
                role="listitem"
                className="shrink-0"
              >
                <button
                  type="button"
                  aria-label={isLatest ? `${marker.ariaLabel} (latest delivery)` : marker.ariaLabel}
                  aria-expanded={isSelected}
                  aria-controls={isSelected ? detailsId : undefined}
                  onClick={() => setSelectedSeq((prev) => (prev === ball.seq ? null : ball.seq))}
                  className={`inline-flex h-8 items-center justify-center rounded-full font-display text-[13.5px] font-bold leading-none tabular-nums transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c5f64a] ${
                    isWidePill ? 'min-w-8 px-2.5' : 'w-8'
                  } ${TONE_CLASSES[marker.tone]} ${ringClass} ${isFresh ? 'kb-marker-pop' : ''}`}
                >
                  {marker.symbol}
                </button>
              </div>
            );
          })}

          {Array.from({ length: remainingLegalSlots }).map((_, idx) => (
            <div key={`slot-${idx}`} aria-hidden="true" className="shrink-0">
              <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-dashed border-white/25 bg-white/[0.03] text-[11px] leading-none text-white/35"
              >
                ○
              </span>
            </div>
          ))}
        </div>
      </div>

      {selectedBall && (
        <div
          id={detailsId}
          role="region"
          aria-label={`Delivery ${selectedBall.label} details`}
          className="mt-2.5 rounded-[12px] border border-white/15 bg-[#071124]/95 p-3 text-[13px] text-slate-200 shadow-lg"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-white">
                Ball {selectedBall.label} ·{' '}
                {playerNamesById.get(selectedBall.bowlerId) ?? selectedBall.bowlerId} to{' '}
                {playerNamesById.get(selectedBall.batterId) ?? selectedBall.batterId}
              </p>
              <p className="mt-0.5 text-slate-300">{formatFactualCommentary(selectedBall).text}</p>
            </div>
            <button
              type="button"
              aria-label="Close delivery details"
              onClick={() => setSelectedSeq(null)}
              className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#c5f64a]"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-300 tabular-nums">
            <span>
              Runs: <strong className="text-white">{selectedBall.totalRuns}</strong>
            </span>
            {selectedBall.extras > 0 && (
              <span>
                Extras: <strong className="text-white">{selectedBall.extras}</strong>
              </span>
            )}
            <span>
              Score:{' '}
              <strong className="text-white">
                {selectedBall.scoreAfter.runs}/{selectedBall.scoreAfter.wickets} (
                {selectedBall.scoreAfter.overs})
              </strong>
            </span>
            {selectedBall.tracking && (
              <>
                <span>
                  Speed: <strong className="text-white">{selectedBall.tracking.speedKmh} km/h</strong>
                </span>
                <span className="capitalize">
                  Length: <strong className="text-white">{selectedBall.tracking.length}</strong>
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
