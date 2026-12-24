import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ApiError } from '../services/api';
import {
  DEFAULT_CHAT_PAGE_LIMIT,
  fetchChatHistorySince,
  fetchLatestChatHistory,
  fetchOlderChatHistory,
  sendChatMessage,
} from '../services/chat';
import type {
  ChatSendFeedback,
  ChatSubmissionSnapshot,
  PendingChatSubmission,
  PublicChatMessage,
  WsChatMessageFrame,
  WsChatResetFrame,
} from '../types/chat';
import { validateChatDraft } from '../utils/chatHelpers';
import {
  composeReferencedText,
  type ChatDeliveryReference,
} from '../utils/chatDeliveryReference';
import { createInitialFanChatState, fanChatReducer } from '../utils/fanChatReducer';

export interface UseFanChatOptions {
  readonly matchId: string;
  readonly token: string | null;
  readonly currentUserId: string | null;
  readonly isChatTabActive: boolean;
  readonly onAuthExpired?: () => void;
}

export function useFanChat(options: UseFanChatOptions) {
  const { matchId, token, currentUserId, isChatTabActive, onAuthExpired } = options;

  const [state, dispatch] = useReducer(fanChatReducer, matchId, createInitialFanChatState);
  const [draft, setDraftState] = useState('');
  const [selectedReference, setSelectedReference] = useState<ChatDeliveryReference | null>(null);
  const [pendingSubmission, setPendingSubmission] = useState<PendingChatSubmission | null>(null);
  const [restorableSubmission, setRestorableSubmission] = useState<ChatSubmissionSnapshot | null>(null);
  const [feedback, setFeedback] = useState<ChatSendFeedback | null>(null);
  const [rateLimitDeadlineMs, setRateLimitDeadlineMs] = useState<number | null>(null);
  const [rateLimitSecondsLeft, setRateLimitSecondsLeft] = useState(0);
  const [chatAnnouncement, setChatAnnouncement] = useState('');

  const [isNearBottom, setIsNearBottom] = useState(true);
  const [isDocumentVisible, setIsDocumentVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  );

  const epochRef = useRef(0);
  const safeCursorRef = useRef<number | undefined>(undefined);
  const isNearBottomRef = useRef(isNearBottom);
  isNearBottomRef.current = isNearBottom;
  const isChatTabActiveRef = useRef(isChatTabActive);
  isChatTabActiveRef.current = isChatTabActive;
  const isDocumentVisibleRef = useRef(isDocumentVisible);
  isDocumentVisibleRef.current = isDocumentVisible;
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const onAuthExpiredRef = useRef(onAuthExpired);
  onAuthExpiredRef.current = onAuthExpired;

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const selectedReferenceRef = useRef(selectedReference);
  selectedReferenceRef.current = selectedReference;
  const pendingSubmissionRef = useRef(pendingSubmission);
  pendingSubmissionRef.current = pendingSubmission;

  const retryCandidateRef = useRef<ChatSubmissionSnapshot | null>(null);
  const pendingBufferHighWaterRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);
  const olderAbortRef = useRef<AbortController | null>(null);
  const sendAbortRef = useRef<AbortController | null>(null);
  const olderInFlightRef = useRef(false);
  const prevUserIdRef = useRef<string | null>(currentUserId);

  // The server identifies replay. Only the announcement is debounced.
  const replayRecoveredCountRef = useRef(0);
  const replaySummaryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (state.safeRecoveryCursor !== null) {
    safeCursorRef.current = state.safeRecoveryCursor;
  }

  // Clear private pending state, references, drafts, and feedback on account change or sign-out.
  useEffect(() => {
    if (prevUserIdRef.current !== currentUserId) {
      prevUserIdRef.current = currentUserId;
      sendAbortRef.current?.abort();
      sendAbortRef.current = null;
      setPendingSubmission(null);
      setRestorableSubmission(null);
      setFeedback(null);
      retryCandidateRef.current = null;
      setDraftState('');
      setSelectedReference(null);
      setRateLimitDeadlineMs(null);
      setRateLimitSecondsLeft(0);
    }
  }, [currentUserId]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setIsDocumentVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const isChatVisibleNow = isChatTabActive && isDocumentVisible && isNearBottom;
  useEffect(() => {
    if (isChatVisibleNow && state.initialized) {
      dispatch({ type: 'MARK_READ' });
    }
  }, [isChatVisibleNow, state.initialized]);

  useEffect(() => {
    if (rateLimitDeadlineMs === null) {
      setRateLimitSecondsLeft(0);
      return;
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((rateLimitDeadlineMs - Date.now()) / 1000));
      setRateLimitSecondsLeft(remaining);
      if (remaining <= 0) {
        setRateLimitDeadlineMs(null);
        setFeedback((prev) => (prev?.kind === 'rate_limited' ? null : prev));
      }
    };
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [rateLimitDeadlineMs]);

  const hydrateLatestHistory = useCallback(
    async (targetEpoch: number) => {
      historyAbortRef.current?.abort();
      const controller = new AbortController();
      historyAbortRef.current = controller;
      dispatch({ type: 'INITIAL_LOAD_START' });

      try {
        const initial = await fetchLatestChatHistory(matchId, {
          limit: DEFAULT_CHAT_PAGE_LIMIT,
          signal: controller.signal,
        });
        if (targetEpoch !== epochRef.current || controller.signal.aborted) return;

        let allMessages: PublicChatMessage[] = [...initial.messages];
        let hasOlder = initial.pagination.hasOlder;
        let safeCursor = initial.latestChatSeq;
        const newestInInitial = initial.pagination.newestChatSeq ?? initial.latestChatSeq;

        const targetHighWater = Math.max(
          initial.latestChatSeq,
          pendingBufferHighWaterRef.current,
        );

        if (targetHighWater > newestInInitial) {
          let catchUpCursor = newestInInitial;
          for (let page = 0; page < 5; page += 1) {
            const catchUp = await fetchChatHistorySince(matchId, catchUpCursor, {
              limit: 100,
              signal: controller.signal,
            });
            if (targetEpoch !== epochRef.current || controller.signal.aborted) return;
            if (catchUp.messages.length > 0) {
              allMessages = [...allMessages, ...catchUp.messages];
            }
            // A paged response can advertise a newer head than it actually contains.
            safeCursor = catchUp.pagination.hasNewer
              ? (catchUp.pagination.newestChatSeq ?? catchUpCursor)
              : catchUp.latestChatSeq;
            if (!catchUp.pagination.hasNewer || catchUp.pagination.newestChatSeq === null) {
              break;
            }
            if (catchUp.pagination.newestChatSeq <= catchUpCursor) {
              break;
            }
            catchUpCursor = catchUp.pagination.newestChatSeq;
            if (catchUpCursor >= targetHighWater) break;
            if (page === 4) {
              // Re-anchor to a contiguous latest window on initial buffer overflow.
              // Older pages remain accessible through the normal history controls.
              const fresh = await fetchLatestChatHistory(matchId, {
                limit: DEFAULT_CHAT_PAGE_LIMIT, signal: controller.signal,
              });
              if (targetEpoch !== epochRef.current || controller.signal.aborted) return;
              allMessages = [...fresh.messages];
              safeCursor = fresh.latestChatSeq;
              hasOlder = fresh.pagination.hasOlder;
            }
          }
        }

        safeCursorRef.current = Math.max(safeCursorRef.current ?? 0, safeCursor);
        dispatch({
          type: 'INITIAL_LOAD_SUCCESS',
          epoch: targetEpoch,
          messages: allMessages,
          hasOlder,
          oldestChatSeq: initial.pagination.oldestChatSeq,
          safeCursor,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (targetEpoch !== epochRef.current || controller.signal.aborted) return;

        const message =
          error instanceof ApiError
            ? error.message
            : "Couldn't load earlier conversations.";
        dispatch({
          type: 'INITIAL_LOAD_ERROR',
          epoch: targetEpoch,
          message,
        });
      }
    },
    [matchId],
  );

  useEffect(() => {
    epochRef.current += 1;
    const currentEpoch = epochRef.current;
    replayRecoveredCountRef.current = 0;
    safeCursorRef.current = undefined;
    pendingBufferHighWaterRef.current = 0;
    dispatch({ type: 'RESET_MATCH', matchId, epoch: currentEpoch });
    void hydrateLatestHistory(currentEpoch);

    return () => {
      historyAbortRef.current?.abort();
      olderAbortRef.current?.abort();
      sendAbortRef.current?.abort();
      if (replaySummaryTimerRef.current !== null) {
        clearTimeout(replaySummaryTimerRef.current);
      }
    };
  }, [hydrateLatestHistory, matchId]);

  const retryInitialLoad = useCallback(() => {
    void hydrateLatestHistory(epochRef.current);
  }, [hydrateLatestHistory]);

  const loadOlderMessages = useCallback(async () => {
    if (olderInFlightRef.current || !state.hasOlder || state.oldestChatSeq === null) {
      return;
    }
    const targetEpoch = epochRef.current;
    olderInFlightRef.current = true;
    olderAbortRef.current?.abort();
    const controller = new AbortController();
    olderAbortRef.current = controller;
    dispatch({ type: 'OLDER_LOAD_START' });

    try {
      const older = await fetchOlderChatHistory(matchId, state.oldestChatSeq, {
        limit: DEFAULT_CHAT_PAGE_LIMIT,
        signal: controller.signal,
      });
      if (targetEpoch !== epochRef.current) return;
      dispatch({
        type: 'OLDER_LOAD_SUCCESS',
        epoch: targetEpoch,
        messages: older.messages,
        hasOlder: older.pagination.hasOlder,
        oldestChatSeq: older.pagination.oldestChatSeq,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (targetEpoch !== epochRef.current) return;
      dispatch({
        type: 'OLDER_LOAD_ERROR',
        epoch: targetEpoch,
        message: "Couldn't load earlier messages.",
      });
    } finally {
      olderInFlightRef.current = false;
    }
  }, [matchId, state.hasOlder, state.oldestChatSeq]);

  const getChatSince = useCallback((): number | undefined => {
    return safeCursorRef.current;
  }, []);

  const announceRecovery = useCallback(() => {
    if (replaySummaryTimerRef.current !== null) clearTimeout(replaySummaryTimerRef.current);
    replaySummaryTimerRef.current = setTimeout(() => {
      const recovered = replayRecoveredCountRef.current;
      replayRecoveredCountRef.current = 0;
      replaySummaryTimerRef.current = null;
      if (recovered > 0 && isChatTabActiveRef.current) {
        setChatAnnouncement(
          `${recovered} missed ${recovered === 1 ? 'message' : 'messages'} recovered.`,
        );
      }
    }, 750);
  }, []);

  const handleWsChatMessage = useCallback(
    (frame: WsChatMessageFrame) => {
      if (frame.matchId !== matchId) return;
      const msg = frame.message;
      pendingBufferHighWaterRef.current = Math.max(
        pendingBufferHighWaterRef.current,
        msg.chatSeq,
      );

      if (safeCursorRef.current !== undefined && msg.chatSeq > safeCursorRef.current) {
        safeCursorRef.current = msg.chatSeq;
      }

      const visibleNow =
        isChatTabActiveRef.current &&
        isDocumentVisibleRef.current &&
        isNearBottomRef.current;

      const isReplayWindow = frame.replay === true;

      dispatch({
        type: 'APPLY_WS_MESSAGE',
        message: msg,
        currentUserId: currentUserIdRef.current,
        isChatVisible: visibleNow,
        isReplay: isReplayWindow,
      });

      if (isReplayWindow) {
        replayRecoveredCountRef.current += 1;
        announceRecovery();
      } else if (visibleNow && msg.author.id !== currentUserIdRef.current) {
        setChatAnnouncement(`${msg.author.name} says ${msg.text}`);
      }

      if (isNearBottomRef.current) {
        dispatch({ type: 'TRIM_TO_WINDOW' });
      }
    },
    [announceRecovery, matchId],
  );

  const handleWsChatReset = useCallback(
    (frame: WsChatResetFrame) => {
      if (frame.matchId !== matchId) return;
      historyAbortRef.current?.abort();
      olderAbortRef.current?.abort();
      epochRef.current += 1;
      const nextEpoch = epochRef.current;
      safeCursorRef.current = frame.latestChatSeq;
      pendingBufferHighWaterRef.current = frame.latestChatSeq;
      dispatch({ type: 'CHAT_RESET_START', latestChatSeq: frame.latestChatSeq });
      void hydrateLatestHistory(nextEpoch);
    },
    [hydrateLatestHistory, matchId],
  );

  const setDraft = useCallback((nextText: string) => {
    setDraftState(nextText);
    // Editing the draft invalidates retry identity unless text matches the failed draft.
    if (
      retryCandidateRef.current &&
      composeReferencedText(selectedReferenceRef.current, nextText.trim()) !==
        retryCandidateRef.current.canonicalSubmittedText
    ) {
      retryCandidateRef.current = null;
    }
    setFeedback((prev) =>
      prev && (prev.kind === 'blocked' || prev.kind === 'validation' || prev.kind === 'conflict')
        ? null
        : prev,
    );
  }, []);

  const restoreSnapshotIfComposerEmpty = useCallback((snapshot: ChatSubmissionSnapshot) => {
    if (draftRef.current === '' && selectedReferenceRef.current === null) {
      setDraftState(snapshot.originalDraft);
      setSelectedReference(snapshot.selectedReference);
      setRestorableSubmission(null);
    } else {
      setRestorableSubmission(snapshot);
    }
  }, []);

  const restoreFailedSubmission = useCallback(() => {
    if (!restorableSubmission) return;
    setDraftState(restorableSubmission.originalDraft);
    setSelectedReference(restorableSubmission.selectedReference);
    setRestorableSubmission(null);
  }, [restorableSubmission]);

  const executeSend = useCallback(
    async (snapshot: ChatSubmissionSnapshot) => {
      const authToken = tokenRef.current;
      if (!authToken) {
        setFeedback({
          kind: 'auth_expired',
          message: 'Please sign in to send messages.',
          canRetry: false,
        });
        return;
      }
      if (rateLimitDeadlineMs !== null && rateLimitDeadlineMs > Date.now()) {
        return;
      }

      sendAbortRef.current?.abort();
      const controller = new AbortController();
      sendAbortRef.current = controller;

      setPendingSubmission({
        ...snapshot,
        status: 'sending',
        errorMessage: null,
      });
      setRestorableSubmission(null);
      setFeedback(null);

      try {
        const res = await sendChatMessage(
          matchId,
          { text: snapshot.canonicalSubmittedText, clientMessageId: snapshot.clientMessageId },
          authToken,
          controller.signal,
        );
        // Ignore stale completion if user switched accounts mid-request.
        if (snapshot.userId !== currentUserIdRef.current) return;
        retryCandidateRef.current = null;
        setPendingSubmission(null);
        dispatch({ type: 'APPLY_POST_MESSAGE', message: res.message });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          setPendingSubmission(null);
          return;
        }
        if (snapshot.userId !== currentUserIdRef.current) return;

        if (error instanceof ApiError) {
          if (error.status === 401 || error.kind === 'unauthorized') {
            setPendingSubmission(null);
            retryCandidateRef.current = null;
            setFeedback({
              kind: 'auth_expired',
              message: 'Your session expired. Please sign in again to send messages.',
              canRetry: false,
            });
            restoreSnapshotIfComposerEmpty(snapshot);
            onAuthExpiredRef.current?.();
            return;
          }

          if (error.status === 422 || error.code === 'CHAT_MESSAGE_BLOCKED') {
            setPendingSubmission(null);
            retryCandidateRef.current = null;
            setFeedback({
              kind: 'blocked',
              message:
                'That message couldn’t be posted. Keep the conversation respectful and try editing it.',
              canRetry: false,
            });
            setChatAnnouncement('Message could not be posted.');
            restoreSnapshotIfComposerEmpty(snapshot);
            return;
          }

          if (error.status === 429 || error.kind === 'rate_limited') {
            const delaySec = error.retryAfterSeconds ?? 10;
            const deadline = Date.now() + delaySec * 1000;
            setRateLimitDeadlineMs(deadline);
            setPendingSubmission(null);
            retryCandidateRef.current = snapshot;
            setFeedback({
              kind: 'rate_limited',
              message: `You're sending messages quickly. Try again in ${delaySec}s.`,
              canRetry: false,
            });
            restoreSnapshotIfComposerEmpty(snapshot);
            return;
          }

          if (error.status === 503 || error.code === 'CHAT_MODERATION_UNAVAILABLE') {
            setPendingSubmission(null);
            retryCandidateRef.current = snapshot;
            setFeedback({
              kind: 'moderation_unavailable',
              message:
                'Message checks are temporarily unavailable. Your message hasn’t been posted. Please try again shortly.',
              canRetry: true,
            });
            restoreSnapshotIfComposerEmpty(snapshot);
            return;
          }

          if (error.status === 409 || error.kind === 'conflict') {
            setPendingSubmission(null);
            retryCandidateRef.current = null;
            setFeedback({
              kind: 'conflict',
              message: 'This message could not be matched to your previous send. Please send again.',
              canRetry: false,
            });
            restoreSnapshotIfComposerEmpty(snapshot);
            return;
          }

          if (error.kind === 'network' || error.kind === 'timeout') {
            retryCandidateRef.current = snapshot;
            setPendingSubmission({
              ...snapshot,
              status: 'uncertain',
              errorMessage: 'Delivery could not be confirmed. Retry or dismiss before sending another message.',
            });
            setFeedback({
              kind: 'uncertain',
              message: 'Delivery could not be confirmed. Your message may still be sent on retry.',
              canRetry: true,
            });
            return;
          }

          setPendingSubmission(null);
          retryCandidateRef.current = snapshot;
          setFeedback({
            kind: 'error',
            message: error.message || 'Could not send message. Please try again.',
            canRetry: true,
          });
          restoreSnapshotIfComposerEmpty(snapshot);
          return;
        }

        setPendingSubmission(null);
        retryCandidateRef.current = snapshot;
        setFeedback({
          kind: 'error',
          message: 'Could not send message. Please try again.',
          canRetry: true,
        });
        restoreSnapshotIfComposerEmpty(snapshot);
      }
    },
    [matchId, rateLimitDeadlineMs, restoreSnapshotIfComposerEmpty],
  );

  const submitDraft = useCallback(() => {
    if (pendingSubmissionRef.current !== null) return;
    if (rateLimitDeadlineMs !== null && rateLimitDeadlineMs > Date.now()) return;

    const currentDraft = draftRef.current;
    const currentRef = selectedReferenceRef.current;
    const composed = composeReferencedText(currentRef, currentDraft);
    const validation = validateChatDraft(composed);
    if (!validation.valid) {
      setFeedback({
        kind: 'validation',
        message: validation.reason,
        canRetry: false,
      });
      return;
    }

    const reuseId =
      retryCandidateRef.current &&
      retryCandidateRef.current.canonicalSubmittedText === validation.text
        ? retryCandidateRef.current.clientMessageId
        : crypto.randomUUID();

    const snapshot: ChatSubmissionSnapshot = {
      clientMessageId: reuseId,
      originalDraft: currentDraft,
      selectedReference: currentRef,
      canonicalSubmittedText: validation.text,
      userId: currentUserIdRef.current,
      matchId,
    };

    setDraftState('');
    setSelectedReference(null);
    void executeSend(snapshot);
  }, [executeSend, matchId, rateLimitDeadlineMs]);

  const retryLastFailedSend = useCallback(() => {
    const candidate =
      pendingSubmissionRef.current?.status === 'uncertain'
        ? pendingSubmissionRef.current
        : retryCandidateRef.current;
    if (!candidate) return;
    if (pendingSubmissionRef.current?.status === 'sending') return;
    if (rateLimitDeadlineMs !== null && rateLimitDeadlineMs > Date.now()) return;

    // Clear composer only if it still holds the exact failed submission being retried.
    if (
      draftRef.current.trim() === candidate.originalDraft.trim() &&
      selectedReferenceRef.current?.ballSeq === candidate.selectedReference?.ballSeq
    ) {
      setDraftState('');
      setSelectedReference(null);
    }
    void executeSend(candidate);
  }, [executeSend, rateLimitDeadlineMs]);

  const dismissPending = useCallback(() => {
    retryCandidateRef.current = null;
    setPendingSubmission(null);
    setFeedback(null);
  }, []);

  const selectDeliveryReference = useCallback((reference: ChatDeliveryReference) => {
    setSelectedReference(reference);
    if (
      retryCandidateRef.current &&
      retryCandidateRef.current.selectedReference?.ballSeq !== reference.ballSeq
    ) {
      retryCandidateRef.current = null;
    }
    setFeedback((prev) => (prev?.kind === 'validation' ? null : prev));
  }, []);

  const clearDeliveryReference = useCallback(() => {
    setSelectedReference(null);
    retryCandidateRef.current = null;
    setFeedback((prev) => (prev?.kind === 'validation' ? null : prev));
  }, []);

  const markAsRead = useCallback(() => {
    dispatch({ type: 'MARK_READ' });
  }, []);

  const updateNearBottom = useCallback((near: boolean) => {
    setIsNearBottom(near);
    if (near && isChatTabActiveRef.current && isDocumentVisibleRef.current) {
      dispatch({ type: 'MARK_READ' });
      dispatch({ type: 'TRIM_TO_WINDOW' });
    }
  }, []);

  return {
    state,
    draft,
    setDraft,
    selectedReference,
    selectDeliveryReference,
    clearDeliveryReference,
    pendingSubmission,
    restorableSubmission,
    restoreFailedSubmission,
    feedback,
    rateLimitSecondsLeft,
    chatAnnouncement,
    isNearBottom,
    updateNearBottom,
    markAsRead,
    submitDraft,
    retryLastFailedSend,
    dismissPending,
    retryInitialLoad,
    loadOlderMessages,
    getChatSince,
    handleWsChatMessage,
    handleWsChatReset,
  };
}
