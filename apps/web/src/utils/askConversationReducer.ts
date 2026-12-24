import type {
  AskContextHint,
  AskMatchResponse,
  AskTurnError,
  ConversationTurn,
} from '../types/ask';

export const MAX_ASK_TURNS = 30;

export interface AskConversationState {
  readonly matchId: string;
  readonly activeCycleNumber: number | null;
  readonly turns: readonly ConversationTurn[];
  readonly activeContext: AskContextHint | null;
  readonly pendingTurnId: string | null;
  readonly cooldownUntilMs: number | null;
}

export type AskConversationAction =
  | { readonly type: 'RESET_FOR_MATCH'; readonly matchId: string; readonly cycleNumber: number | null }
  | { readonly type: 'SYNC_CYCLE'; readonly cycleNumber: number | null }
  | { readonly type: 'SUBMIT_START'; readonly turn: ConversationTurn }
  | { readonly type: 'SUBMIT_SUCCESS'; readonly turnId: string; readonly response: AskMatchResponse }
  | { readonly type: 'SUBMIT_ERROR'; readonly turnId: string; readonly error: AskTurnError }
  | { readonly type: 'CANCEL_PENDING'; readonly turnId: string }
  | { readonly type: 'CLEAR_CONTEXT' }
  | { readonly type: 'CLEAR_CONVERSATION' }
  | { readonly type: 'SET_COOLDOWN'; readonly untilMs: number | null };

export function createInitialAskState(
  matchId: string,
  cycleNumber: number | null = null,
): AskConversationState {
  return {
    matchId,
    activeCycleNumber: cycleNumber,
    turns: [],
    activeContext: null,
    pendingTurnId: null,
    cooldownUntilMs: null,
  };
}

function boundTurns(turns: ConversationTurn[]): ConversationTurn[] {
  if (turns.length <= MAX_ASK_TURNS) return turns;
  const excess = turns.length - MAX_ASK_TURNS;
  const trimmed: ConversationTurn[] = [];
  let removed = 0;
  for (const t of turns) {
    if (removed < excess && t.status !== 'pending') {
      removed += 1;
      continue;
    }
    trimmed.push(t);
  }
  return trimmed;
}

export function askConversationReducer(
  state: AskConversationState,
  action: AskConversationAction,
): AskConversationState {
  switch (action.type) {
    case 'RESET_FOR_MATCH':
      return createInitialAskState(action.matchId, action.cycleNumber);

    case 'SYNC_CYCLE': {
      if (action.cycleNumber === state.activeCycleNumber) {
        return state;
      }
      // Clear stale player-specific context on cycle change, preserve conversation history.
      return {
        ...state,
        activeCycleNumber: action.cycleNumber,
        activeContext: null,
      };
    }

    case 'SUBMIT_START': {
      const nextTurns = boundTurns([...state.turns, action.turn]);
      return {
        ...state,
        turns: nextTurns,
        pendingTurnId: action.turn.id,
      };
    }

    case 'SUBMIT_SUCCESS': {
      if (action.response.matchId !== state.matchId) {
        return state;
      }
      const idx = state.turns.findIndex((t) => t.id === action.turnId);
      if (idx < 0 || state.turns[idx]!.status !== 'pending') {
        return state;
      }
      const updatedTurn: ConversationTurn = {
        ...state.turns[idx]!,
        status: 'complete',
        response: action.response,
      };
      const nextTurns = state.turns.slice();
      nextTurns[idx] = updatedTurn;

      // A late answer is useful history, but cannot restore a previous match's player.
      const { context, cycleNumber, status } = action.response;
      const nextContext =
        status === 'answered' && context?.playerId && cycleNumber !== null &&
        cycleNumber === state.activeCycleNumber && context.cycleNumber === cycleNumber
          ? context
          : null;

      return {
        ...state,
        turns: nextTurns,
        pendingTurnId: state.pendingTurnId === action.turnId ? null : state.pendingTurnId,
        activeContext: nextContext,
      };
    }

    case 'SUBMIT_ERROR': {
      const idx = state.turns.findIndex((t) => t.id === action.turnId);
      if (idx < 0 || state.turns[idx]!.status !== 'pending') {
        return state;
      }
      const updatedTurn: ConversationTurn = {
        ...state.turns[idx]!,
        status: 'error',
        error: action.error,
      };
      const nextTurns = state.turns.slice();
      nextTurns[idx] = updatedTurn;
      return {
        ...state,
        turns: nextTurns,
        pendingTurnId: state.pendingTurnId === action.turnId ? null : state.pendingTurnId,
      };
    }

    case 'CANCEL_PENDING': {
      const idx = state.turns.findIndex((t) => t.id === action.turnId);
      if (idx < 0 || state.turns[idx]!.status !== 'pending') {
        return {
          ...state,
          pendingTurnId: state.pendingTurnId === action.turnId ? null : state.pendingTurnId,
        };
      }
      const updatedTurn: ConversationTurn = {
        ...state.turns[idx]!,
        status: 'cancelled',
      };
      const nextTurns = state.turns.slice();
      nextTurns[idx] = updatedTurn;
      return {
        ...state,
        turns: nextTurns,
        pendingTurnId: state.pendingTurnId === action.turnId ? null : state.pendingTurnId,
      };
    }

    case 'CLEAR_CONTEXT':
      return {
        ...state,
        activeContext: null,
      };

    case 'CLEAR_CONVERSATION':
      return {
        ...state,
        turns: [],
        activeContext: null,
        pendingTurnId: null,
      };

    case 'SET_COOLDOWN':
      return {
        ...state,
        cooldownUntilMs: action.untilMs,
      };

    default:
      return state;
  }
}
