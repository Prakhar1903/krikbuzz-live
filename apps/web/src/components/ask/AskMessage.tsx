import { memo, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  Database,
  Info,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import type { MatchStatus } from '@krikbuzz/shared';
import type { ConversationTurn } from '../../types/ask';
import type { ConnectionStatus } from '../../types/liveMatch';
import { computeAskFreshness } from '../../utils/askFreshness';
import { sanitizeSuggestions } from '../../utils/askSuggestions';
import { AskEvidenceRenderer } from './AskEvidenceRenderer';
import { MatchIntelligenceMark } from './MatchIntelligenceMark';

export interface AskMessageProps {
  readonly turn: ConversationTurn;
  readonly isLatestTurn: boolean;
  readonly activeCycleNumber: number | null;
  readonly visibleSeq: number;
  readonly connectionStatus: ConnectionStatus;
  readonly matchStatus?: MatchStatus;
  readonly matchTitle: string;
  readonly disableActions?: boolean;
  readonly activePlayerId?: string;
  readonly onSelectFollowUp: (question: string, context: ConversationTurn['requestContext']) => void;
  readonly onRefresh: (turn: ConversationTurn) => void;
  readonly onRetry: (turn: ConversationTurn) => void;
  readonly onCancelPending: () => void;
}

function PendingStatusText() {
  const [elapsedSec, setElapsedSec] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const label =
    elapsedSec >= 7
      ? 'This is taking a little longer.'
      : elapsedSec >= 3
        ? 'Still checking your question…'
        : 'Checking match data…';

  return <span className="text-[13px] font-medium text-[var(--text-secondary)]">{label}</span>;
}

export const AskMessage = memo(function AskMessage({
  turn,
  isLatestTurn,
  activeCycleNumber,
  visibleSeq,
  connectionStatus,
  matchStatus,
  matchTitle,
  disableActions = false,
  activePlayerId,
  onSelectFollowUp,
  onRefresh,
  onRetry,
  onCancelPending,
}: AskMessageProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (copyState === 'idle') return;
    const timer = setTimeout(() => setCopyState('idle'), 2200);
    return () => clearTimeout(timer);
  }, [copyState]);

  const response = turn.response;
  const freshness = response?.status === 'answered' && response.source === 'match_data'
    ? computeAskFreshness({
        responseCycleNumber: response.cycleNumber,
        responseAsOfSeq: response.asOfSeq,
        activeCycleNumber,
        visibleSeq,
        connectionStatus,
        matchStatus,
      })
    : null;

  const sameCycle = activeCycleNumber !== null && turn.submittedCycleNumber === activeCycleNumber;
  const canRepeat = sameCycle && (!turn.requestContext?.playerId ||
    (turn.requestContext.playerId === activePlayerId && turn.requestContext.cycleNumber === activeCycleNumber));
  const hasValidContext = Boolean(activePlayerId && response?.context?.playerId === activePlayerId &&
    response.context.cycleNumber === activeCycleNumber);

  const suggestions = response && (response.cycleNumber ?? turn.submittedCycleNumber) === activeCycleNumber
    ? sanitizeSuggestions(response.suggestions, turn.question, hasValidContext)
    : [];

  const handleCopy = async () => {
    if (!response) return;
    const text = `${response.answer}\n\n${matchTitle} · Krikbuzz Live\nSimulated match`;
    try {
      await navigator.clipboard.writeText(text);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      {/* User Question */}
      <div className="flex justify-end">
        <div className="max-w-[85%] sm:max-w-[75%] rounded-[14px] rounded-br-[4px] bg-[var(--primary)] px-3.5 py-2.5 text-[14px] leading-relaxed text-[var(--primary-contrast)] shadow-xs">
          <p className="break-words">{turn.question}</p>
        </div>
      </div>

      {/* Assistant Area */}
      <div className="flex items-start gap-2.5 sm:gap-3">
        <div className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--primary)]/25 bg-[var(--primary-soft)] text-[var(--primary)]">
          <MatchIntelligenceMark size={17} spinning={turn.status === 'pending'} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase">
              Krikbuzz Intelligence
            </span>
            {turn.isRefreshed && (
              <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-muted)]">
                Updated answer
              </span>
            )}
          </div>

          {turn.status === 'pending' && (
            <div className="mt-1.5 flex flex-wrap items-center gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5">
              <PendingStatusText />
              <button
                type="button"
                onClick={onCancelPending}
                className="ml-auto inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[11.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X size={12} aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          )}

          {turn.status === 'cancelled' && (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
              <span>Question cancelled.</span>
              {canRepeat && <button
                type="button"
                disabled={disableActions}
                onClick={() => onRetry(turn)}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--primary)] hover:underline disabled:opacity-50"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Ask again</span>
              </button>}
            </div>
          )}

          {turn.status === 'error' && turn.error && (
            <div
              role="alert"
              className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[13px] text-[var(--text-primary)]"
            >
              <span className="flex items-center gap-2">
                <AlertCircle size={15} aria-hidden="true" className="shrink-0 text-[var(--danger)]" />
                <span>{turn.error.message}</span>
              </span>
              {canRepeat && turn.error.retryable && (
                <button
                  type="button"
                  disabled={disableActions}
                  onClick={() => onRetry(turn)}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] hover:text-[var(--primary)] disabled:opacity-50"
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          {turn.status === 'complete' && response && (
            <div className="mt-1.5">
              {response.status === 'unsupported' || response.status === 'clarification_required' ? (
                <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-3 text-[14px] leading-relaxed text-[var(--text-secondary)]">
                  <div className="flex items-start gap-2">
                    <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--primary)]" />
                    <p className="break-words">{response.answer}</p>
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-[14.5px] sm:text-[15px] leading-relaxed text-[var(--text-primary)] break-words">
                    {response.answer}
                  </p>
                  <AskEvidenceRenderer evidence={response.evidence} />
                </>
              )}

              {/* Source, Freshness & Actions */}
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] text-[var(--text-muted)]">
                {response.status === 'answered' && response.source === 'match_data' && (
                  <span
                    title={
                      response.interpretation === 'gemini'
                        ? 'AI interpreted your question. Match statistics were calculated by the server.'
                        : 'Answered directly from recorded match statistics.'
                    }
                    className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]"
                  >
                    <Database size={11} aria-hidden="true" className="text-[var(--primary)]" />
                    <span>Match data</span>
                    {response.interpretation === 'gemini' && (
                      <span className="text-[var(--text-muted)]">· AI interpreted</span>
                    )}
                  </span>
                )}

                {canRepeat && response.status === 'unavailable' && (
                  <button
                    type="button"
                    disabled={disableActions}
                    onClick={() => onRetry(turn)}
                    className="inline-flex items-center gap-1 font-semibold text-[var(--primary)] hover:underline disabled:opacity-50"
                  >
                    <RotateCcw size={11} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                )}

                {freshness && (
                  <span className="tabular-nums">{freshness.label}</span>
                )}

                <div className="ml-auto flex items-center gap-2">
                  {canRepeat && freshness?.canRefresh &&
                    response.status === 'answered' &&
                    isLatestTurn && (
                      <button
                        type="button"
                        disabled={disableActions}
                        onClick={() => onRefresh(turn)}
                        aria-label="Refresh answer with latest match data"
                        className="inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 font-semibold text-[var(--primary)] hover:bg-[var(--primary-soft)] disabled:opacity-50"
                      >
                        <RefreshCw size={11} aria-hidden="true" />
                        <span>Refresh</span>
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    aria-live="polite"
                    aria-label={copyState === 'failed' ? 'Could not copy answer' : copyState === 'copied' ? 'Answer copied' : 'Copy answer'}
                    className="inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    {copyState === 'copied' ? (
                      <>
                        <Check size={11} aria-hidden="true" className="text-emerald-500" />
                        <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={11} aria-hidden="true" />
                        <span>{copyState === 'failed' ? 'Could not copy' : 'Copy'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Follow-up Suggestion Chips */}
              {suggestions.length > 0 && isLatestTurn && (
                <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Suggested follow-up questions">
                  {suggestions.map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      disabled={disableActions}
                      onClick={() =>
                        onSelectFollowUp(
                          sug,
                          hasValidContext ? response.context : undefined,
                        )
                      }
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                    >
                      <span>{sug}</span>
                      <ArrowUpRight size={12} aria-hidden="true" className="text-[var(--text-muted)]" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
