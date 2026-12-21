import { useCallback, useEffect, useRef, useState } from 'react';
import type { PublicMatch } from '@krikbuzz/shared';
import { Check, Share2 } from 'lucide-react';
import { Button } from '../components/common/Button';
import { ErrorState } from '../components/common/ErrorState';
import { Skeleton } from '../components/common/Skeleton';
import { AppLayout } from '../components/layout/AppLayout';
import { MatchCoverage } from '../components/matches/MatchCoverage';
import { MatchDetails } from '../components/matches/MatchDetails';
import { MatchScoreboard } from '../components/matches/MatchScoreboard';
import { ApiError } from '../services/api';
import { fetchMatches, selectDemoMatch } from '../services/matches';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; match: PublicMatch }
  | { kind: 'empty' }
  | { kind: 'missing_demo' }
  | { kind: 'error'; message: string; offline: boolean };

export function HomePage() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [retrying, setRetrying] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadMatch = useCallback(async (isRetry = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRetry) {
      setRetrying(true);
    } else {
      setState({ kind: 'loading' });
    }

    try {
      const data = await fetchMatches(controller.signal);
      if (data.matches.length === 0) {
        setState({ kind: 'empty' });
        return;
      }

      const demo = selectDemoMatch(data.matches);
      if (!demo) {
        setState({ kind: 'missing_demo' });
        return;
      }

      setState({ kind: 'ready', match: demo });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      const offline =
        error instanceof ApiError &&
        error.kind === 'network' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine === false;

      setState({
        kind: 'error',
        offline,
        message: offline
          ? "You're offline. Check your connection and try again."
          : "Couldn't load match details. Please try again.",
      });
    } finally {
      if (isRetry) {
        setRetrying(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadMatch(false);
    return () => {
      abortRef.current?.abort();
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, [loadMatch]);

  useEffect(() => {
    if (state.kind !== 'error') return;
    const retry = () => void loadMatch(true);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [state.kind, loadMatch]);

  const showShareMessage = useCallback((message: string) => {
    setShareFeedback(message);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setShareFeedback(null);
    }, 2800);
  }, []);

  const handleShare = useCallback(async () => {
    const shareUrl = window.location.href;
    const matchTitle =
      state.kind === 'ready'
        ? `${state.match.teamA} vs ${state.match.teamB} — Krikbuzz Live`
        : 'Krikbuzz Live — Match Centre';

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: matchTitle,
          text: `Follow ${matchTitle}`,
          url: shareUrl,
        });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }
        // Fall through to clipboard fallback on non-cancel share failures.
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showShareMessage('Match link copied');
        return;
      } catch {
        showShareMessage('Could not copy link');
        return;
      }
    }

    showShareMessage('Copy the URL from your browser bar');
  }, [showShareMessage, state]);

  return (
    <AppLayout>
      <div className="container-shell py-4 sm:py-5">
        {/* Compact editorial heading row */}
        <div className="mb-3.5 flex items-center justify-between gap-3 sm:mb-4">
          <h1 className="font-display text-[26px] leading-none font-extrabold tracking-[0.01em] text-[var(--text-primary)] uppercase sm:text-[32px]">
            Match Centre
          </h1>

          <div className="flex items-center gap-2.5">
            {shareFeedback && (
              <span
                role="status"
                aria-live="polite"
                className="hidden items-center gap-1 rounded-[8px] border border-[var(--success-border)] bg-[var(--success-soft)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--success)] sm:inline-flex"
              >
                <Check size={13} aria-hidden="true" />
                {shareFeedback}
              </span>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleShare()}
              aria-label="Share match link"
            >
              {shareFeedback ? (
                <Check size={15} aria-hidden="true" className="text-[var(--success)]" />
              ) : (
                <Share2 size={15} aria-hidden="true" />
              )}
              <span className="sm:hidden">{shareFeedback ? 'Copied' : 'Share'}</span>
              <span className="hidden sm:inline">Share match</span>
            </Button>
          </div>
        </div>

        {/* Accessible share status for mobile */}
        {shareFeedback && (
          <p
            role="status"
            aria-live="polite"
            className="mb-3 text-[13px] font-medium text-[var(--success)] sm:hidden"
          >
            {shareFeedback}
          </p>
        )}

        {state.kind === 'loading' && (
          <div
            aria-busy="true"
            aria-label="Loading match details"
            className="space-y-5 sm:space-y-6"
          >
            <Skeleton className="h-[214px] w-full rounded-[16px] sm:h-[252px] md:rounded-[20px] lg:h-[268px]" />
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(290px,1fr)] lg:gap-6">
              <Skeleton className="h-[280px] w-full rounded-[14px]" />
              <div className="space-y-5">
                <Skeleton className="h-[230px] w-full rounded-[14px]" />
                <Skeleton className="h-[146px] w-full rounded-[14px]" />
              </div>
            </div>
          </div>
        )}

        {state.kind === 'error' && (
          <ErrorState
            title={state.offline ? "You're offline" : 'Match unavailable'}
            message={state.message}
            offline={state.offline}
            retrying={retrying}
            onRetry={() => void loadMatch(true)}
          />
        )}

        {state.kind === 'empty' && (
          <section className="surface-card flex flex-col items-center justify-center px-6 py-14 text-center">
            <h2 className="text-[19px] font-semibold text-[var(--text-primary)]">
              No matches available
            </h2>
            <p className="mt-1.5 max-w-[40ch] text-[14.5px] text-[var(--text-secondary)]">
              No fixtures are currently listed in the match centre. Check back shortly.
            </p>
            <Button
              variant="secondary"
              size="md"
              loading={retrying}
              onClick={() => void loadMatch(true)}
              className="mt-5"
            >
              Refresh matches
            </Button>
          </section>
        )}

        {state.kind === 'missing_demo' && (
          <section className="surface-card flex flex-col items-center justify-center px-6 py-14 text-center">
            <h2 className="text-[19px] font-semibold text-[var(--text-primary)]">
              Featured match not found
            </h2>
            <p className="mt-1.5 max-w-[42ch] text-[14.5px] text-[var(--text-secondary)]">
              The featured demo match is not currently available from the server.
            </p>
            <Button
              variant="secondary"
              size="md"
              loading={retrying}
              onClick={() => void loadMatch(true)}
              className="mt-5"
            >
              Retry
            </Button>
          </section>
        )}

        {state.kind === 'ready' && (
          <div className="animate-page-enter space-y-4 sm:space-y-5">
            <MatchScoreboard match={state.match} />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.85fr)_minmax(296px,1fr)] lg:gap-5">
              <MatchCoverage status={state.match.status} />
              <MatchDetails match={state.match} />
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
