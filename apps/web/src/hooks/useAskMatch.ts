import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { isPlayerFollowUp } from '../utils/askSuggestions';
import { ApiError } from '../services/api';
import { askMatchQuestion } from '../services/ask';
import type {
  AskContextHint,
  AskTurnError,
  ConversationTurn,
} from '../types/ask';
import {
  askConversationReducer,
  createInitialAskState,
} from '../utils/askConversationReducer';

export interface UseAskMatchOptions {
  readonly cursorEpoch: number;
  readonly matchId: string;
  readonly activeCycleNumber: number | null;
  readonly token: string | null;
  readonly onAuthExpired?: () => void;
}

function toAskTurnError(error: unknown): AskTurnError {
  if (error instanceof ApiError) {
    if (error.kind === 'rate_limited') {
      return {
        kind: 'rate_limited',
        message: 'Too many questions. Try again after the cooldown.',
        retryable: false,
      };
    }
    if (error.kind === 'timeout') {
      return {
        kind: 'timeout',
        message: 'The answer took too long. You can try again.',
        retryable: true,
      };
    }
    if (error.kind === 'network') {
      return {
        kind: 'network',
        message: 'Connection lost. Your question has been saved in this conversation.',
        retryable: true,
      };
    }
    if (error.kind === 'unauthorized') {
      return {
        kind: 'unauthorized',
        message: 'Your session expired. Sign in again or continue as a guest.',
        retryable: true,
      };
    }
    if (error.kind === 'not_found') {
      return {
        kind: 'not_found',
        message: 'This match is no longer available.',
        retryable: false,
      };
    }
    if (error.kind === 'validation') {
      return {
        kind: 'validation',
        message: error.message,
        retryable: false,
      };
    }
    if (error.code === 'MALFORMED_ASK_RESPONSE') {
      return {
        kind: 'malformed',
        message: error.message,
        retryable: true,
      };
    }
    return {
      kind: 'server',
      message: error.message || 'Unable to answer right now. Please try again.',
      retryable: true,
    };
  }
  return {
    kind: 'server',
    message: 'Unable to answer right now. Please try again.',
    retryable: true,
  };
}

function createTurnId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ask-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function useAskMatch(options: UseAskMatchOptions) {
  const { cursorEpoch, matchId, activeCycleNumber, token, onAuthExpired } = options;
  const [state, dispatch] = useReducer(
    askConversationReducer,
    { matchId, activeCycleNumber },
    (init) => createInitialAskState(init.matchId, init.activeCycleNumber),
  );
  const [draft, setDraft] = useState('');
  const [cooldownSecondsLeft, setCooldownSecondsLeft] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  const epochRef = useRef(cursorEpoch);
  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const pendingTurnRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const onAuthExpiredRef = useRef(onAuthExpired);
  onAuthExpiredRef.current = onAuthExpired;

  // Reset when matchId changes; sync cycle changes cleanly.
  useEffect(() => {
    if (stateRef.current.matchId !== matchId || epochRef.current !== cursorEpoch) {
      epochRef.current = cursorEpoch;
      setDraft('');
      setAnnouncement('');
      generationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      pendingTurnRef.current = null;
      dispatch({ type: 'RESET_FOR_MATCH', matchId, cycleNumber: activeCycleNumber });
    }
  }, [matchId, activeCycleNumber, cursorEpoch]);

  useEffect(() => {
    dispatch({ type: 'SYNC_CYCLE', cycleNumber: activeCycleNumber });
  }, [activeCycleNumber]);

  // Cooldown countdown derived from absolute timestamp so tab switches never drift.
  useEffect(() => {
    const until = state.cooldownUntilMs;
    if (!until) {
      setCooldownSecondsLeft(0);
      return;
    }
    const update = () => {
      const remaining = Math.ceil((until - Date.now()) / 1000);
      if (remaining <= 0) {
        setCooldownSecondsLeft(0);
        dispatch({ type: 'SET_COOLDOWN', untilMs: null });
      } else {
        setCooldownSecondsLeft(remaining);
      }
    };
    update();
    const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [state.cooldownUntilMs]);

  // Abort pending request on final unmount.
  useEffect(() => {
    return () => {
      generationRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  const submitQuestion = useCallback(
    async (
      rawQuestion: string,
      opts?: {
        readonly contextOverride?: AskContextHint | null;
        readonly clearDraft?: boolean;
        readonly isRefreshed?: boolean;
      },
    ): Promise<boolean> => {
      const trimmed = rawQuestion.trim();
      if (!trimmed) return false;
      if (pendingTurnRef.current !== null || stateRef.current.pendingTurnId !== null) {
        return false;
      }
      if (stateRef.current.cooldownUntilMs && stateRef.current.cooldownUntilMs > Date.now()) {
        return false;
      }

      const turnId = createTurnId();
      const myGen = ++generationRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      pendingTurnRef.current = turnId;

      const player = stateRef.current.activeContext;
      const hint = opts?.contextOverride === undefined ? player : opts.contextOverride;
      const reqContext = isPlayerFollowUp(trimmed) && hint?.playerId &&
        hint.playerId === player?.playerId && hint.cycleNumber === activeCycleNumber
          ? hint : undefined;
      if (opts?.contextOverride?.playerId && isPlayerFollowUp(trimmed) && !reqContext) return false;
      setAnnouncement('');

      const turn: ConversationTurn = {
        id: turnId,
        matchId,
        question: trimmed,
        requestContext: reqContext,
        submittedAt: new Date().toISOString(),
        submittedCycleNumber: activeCycleNumber,
        status: 'pending',
        isRefreshed: opts?.isRefreshed,
      };

      dispatch({ type: 'SUBMIT_START', turn });
      if (opts?.clearDraft) {
        setDraft('');
      }

      try {
        const response = await askMatchQuestion({
          matchId,
          question: trimmed,
          context: reqContext,
          token,
          signal: controller.signal,
        });

        if (generationRef.current !== myGen || controller.signal.aborted) {
          return false;
        }
        pendingTurnRef.current = null;
        abortRef.current = null;
        dispatch({ type: 'SUBMIT_SUCCESS', turnId, response });
        setAnnouncement(response.answer);
        return true;
      } catch (error) {
        if (controller.signal.aborted || generationRef.current !== myGen) {
          return false;
        }
        pendingTurnRef.current = null;
        abortRef.current = null;

        if (error instanceof ApiError) {
          if (error.kind === 'unauthorized' && token) {
            onAuthExpiredRef.current?.();
          }
          if (error.kind === 'rate_limited') {
            if (opts?.clearDraft) setDraft((current) => current || rawQuestion);
            const secs = error.retryAfterSeconds ?? 30;
            dispatch({ type: 'SET_COOLDOWN', untilMs: Date.now() + secs * 1000 });
          }
        }

        const turnError = toAskTurnError(error);
        dispatch({ type: 'SUBMIT_ERROR', turnId, error: turnError });
        setAnnouncement(turnError.message);
        return false;
      }
    },
    [activeCycleNumber, matchId, token],
  );

  const cancelPending = useCallback(() => {
    const turnId = pendingTurnRef.current ?? stateRef.current.pendingTurnId;
    if (!turnId) return;
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    pendingTurnRef.current = null;
    dispatch({ type: 'CANCEL_PENDING', turnId });
    setAnnouncement('Question cancelled.');
  }, []);

  const retryTurn = useCallback(
    (turn: ConversationTurn) => {
      if (turn.submittedCycleNumber !== activeCycleNumber) return;
      const validCtx = turn.requestContext ?? null;
      void submitQuestion(turn.question, { contextOverride: validCtx });
    },
    [activeCycleNumber, submitQuestion],
  );

  const refreshTurn = useCallback(
    (turn: ConversationTurn) => {
      if (turn.submittedCycleNumber !== activeCycleNumber) return;
      const validCtx = turn.requestContext ?? null;
      void submitQuestion(turn.question, {
        contextOverride: validCtx,
        isRefreshed: true,
      });
    },
    [activeCycleNumber, submitQuestion],
  );

  const clearContext = useCallback(() => {
    dispatch({ type: 'CLEAR_CONTEXT' });
  }, []);

  const clearConversation = useCallback(() => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    pendingTurnRef.current = null;
    setDraft('');
    dispatch({ type: 'CLEAR_CONVERSATION' });
    setAnnouncement('Conversation cleared.');
  }, []);

  return {
    state,
    draft,
    setDraft,
    cooldownSecondsLeft,
    announcement,
    isPending: state.pendingTurnId !== null,
    submitQuestion,
    cancelPending,
    retryTurn,
    refreshTurn,
    clearContext,
    clearConversation,
  };
}

export type UseAskMatchResult = ReturnType<typeof useAskMatch>;
