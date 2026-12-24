import { describe, expect, it } from 'vitest';
import { buildMatchWebSocketUrl, parseWsMessage } from '../src/services/matchSocket';
import type { PublicChatMessage } from '../src/types/chat';
import {
  formatUnreadBadgeCount,
  insertReactionAtCursor,
  normalizeChatInput,
  shouldGroupMessages,
  validateChatDraft,
} from '../src/utils/chatHelpers';
import {
  createInitialFanChatState,
  fanChatReducer,
  MAX_WINDOW_CHAT_MESSAGES,
} from '../src/utils/fanChatReducer';

function makeChatMsg(overrides: Partial<PublicChatMessage> = {}): PublicChatMessage {
  const chatSeq = overrides.chatSeq ?? 1;
  return {
    id: overrides.id ?? `msg-${chatSeq}`,
    matchId: overrides.matchId ?? 'demo',
    chatSeq,
    text: overrides.text ?? `Message ${chatSeq}`,
    author: overrides.author ?? { id: 'user-1', name: 'Aarav' },
    createdAt: overrides.createdAt ?? '2026-12-22T12:00:00.000Z',
  };
}

describe('Fan Chat WebSocket URL & Frame Parser', () => {
  it('builds ball, prediction, chat, and combined URLs while preserving chatSince=0', () => {
    const base = 'https://krikbuzz.example.com/';

    expect(buildMatchWebSocketUrl('demo', 123, base)).toBe(
      'wss://krikbuzz.example.com/ws?matchId=demo&since=123',
    );
    expect(
      buildMatchWebSocketUrl('demo', 123, base, { subscribePredictions: true }),
    ).toBe('wss://krikbuzz.example.com/ws?matchId=demo&since=123&updates=predictions');

    expect(
      buildMatchWebSocketUrl('demo', 123, base, {
        subscribeChat: true,
        chatSince: 0,
      }),
    ).toBe('wss://krikbuzz.example.com/ws?matchId=demo&since=123&updates=chat&chatSince=0');

    expect(
      buildMatchWebSocketUrl('demo', 123, base, {
        subscribePredictions: true,
        subscribeChat: true,
        chatSince: 42,
      }),
    ).toBe(
      'wss://krikbuzz.example.com/ws?matchId=demo&since=123&updates=predictions%2Cchat&chatSince=42',
    );

    // Omit chatSince when chat is not subscribed
    expect(
      buildMatchWebSocketUrl('demo', 123, base, {
        subscribePredictions: true,
        subscribeChat: false,
        chatSince: 42,
      }),
    ).toBe('wss://krikbuzz.example.com/ws?matchId=demo&since=123&updates=predictions');
  });

  it('parses valid chat_message and chat_reset frames and preserves ball/prediction frames', () => {
    const validMsg = makeChatMsg({ chatSeq: 42 });
    const parsedChat = parseWsMessage(
      JSON.stringify({
        type: 'chat_message',
        matchId: 'demo',
        chatSeq: 42,
        message: validMsg,
      }),
    );
    expect(parsedChat?.type).toBe('chat_message');

    const parsedReset = parseWsMessage(
      JSON.stringify({
        type: 'chat_reset',
        matchId: 'demo',
        reason: 'CURSOR_AHEAD',
        latestChatSeq: 18,
      }),
    );
    expect(parsedReset).toEqual({
      type: 'chat_reset',
      matchId: 'demo',
      reason: 'CURSOR_AHEAD',
      latestChatSeq: 18,
    });

    const parsedBall = parseWsMessage(JSON.stringify({ type: 'ball', seq: 1 }));
    expect(parsedBall?.type).toBe('ball');

    const parsedPred = parseWsMessage(
      JSON.stringify({
        type: 'predictions_updated',
        matchId: 'demo',
        asOfSeq: 12,
        cycleNumber: 1,
        innings: 1,
        over: 1,
        reason: 'over_completed',
        leaderboardChanged: true,
      }),
    );
    expect(parsedPred?.type).toBe('predictions_updated');
  });

  it.each([
    ['negative chatSeq', { type: 'chat_message', matchId: 'demo', chatSeq: 0, message: makeChatMsg({ chatSeq: 0 }) }],
    ['mismatched nested chatSeq', { type: 'chat_message', matchId: 'demo', chatSeq: 5, message: makeChatMsg({ chatSeq: 6 }) }],
    ['mismatched nested matchId', { type: 'chat_message', matchId: 'demo', chatSeq: 5, message: makeChatMsg({ matchId: 'other', chatSeq: 5 }) }],
    ['missing author id', { type: 'chat_message', matchId: 'demo', chatSeq: 5, message: { ...makeChatMsg({ chatSeq: 5 }), author: { id: '', name: 'Aarav' } } }],
    ['invalid reset reason', { type: 'chat_reset', matchId: 'demo', reason: 'OTHER', latestChatSeq: 0 }],
    ['negative reset seq', { type: 'chat_reset', matchId: 'demo', reason: 'CURSOR_AHEAD', latestChatSeq: -1 }],
  ])('rejects malformed chat frame: %s', (_label, payload) => {
    expect(parseWsMessage(JSON.stringify(payload))).toBeNull();
  });
});

describe('Fan Chat Reducer — Hydration, Ordering, Reset & Unread', () => {
  it('hydrates empty and chronological initial history without unread count', () => {
    let state = createInitialFanChatState('demo');
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [],
      hasOlder: false,
      oldestChatSeq: null,
      safeCursor: 0,
    });
    expect(state.initialized).toBe(true);
    expect(state.messages).toEqual([]);
    expect(state.unreadCount).toBe(0);
    expect(state.safeRecoveryCursor).toBe(0);

    let state2 = createInitialFanChatState('demo');
    state2 = fanChatReducer(state2, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 3 }), makeChatMsg({ chatSeq: 1 }), makeChatMsg({ chatSeq: 2 })],
      hasOlder: true,
      oldestChatSeq: 1,
      safeCursor: 3,
    });
    expect(state2.messages.map((m) => m.chatSeq)).toEqual([1, 2, 3]);
    expect(state2.unreadCount).toBe(0);
    expect(state2.safeRecoveryCursor).toBe(3);
  });

  it('buffers WS messages arriving before initial history resolves and merges without loss', () => {
    let state = createInitialFanChatState('demo');

    // WS delivers seq 11 while initial REST is still in flight
    state = fanChatReducer(state, {
      type: 'APPLY_WS_MESSAGE',
      message: makeChatMsg({ chatSeq: 11, author: { id: 'user-2', name: 'Riya' } }),
      currentUserId: 'user-1',
      isChatVisible: false,
    });
    expect(state.initialized).toBe(false);
    expect(state.pendingBuffer).toHaveLength(1);
    expect(state.safeRecoveryCursor).toBeNull();

    // Initial REST resolves with 8..10
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 8 }), makeChatMsg({ chatSeq: 9 }), makeChatMsg({ chatSeq: 10 })],
      hasOlder: true,
      oldestChatSeq: 8,
      safeCursor: 10,
    });
    expect(state.messages.map((m) => m.chatSeq)).toEqual([8, 9, 10, 11]);
    expect(state.pendingBuffer).toEqual([]);
    expect(state.safeRecoveryCursor).toBe(10);
  });

  it('prepends older history, deduplicates overlaps, and never advances safeRecoveryCursor', () => {
    let state = createInitialFanChatState('demo');
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 10 }), makeChatMsg({ chatSeq: 11 })],
      hasOlder: true,
      oldestChatSeq: 10,
      safeCursor: 11,
    });

    state = fanChatReducer(state, {
      type: 'OLDER_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 7 }), makeChatMsg({ chatSeq: 9 }), makeChatMsg({ chatSeq: 10 })],
      hasOlder: false,
      oldestChatSeq: 7,
    });
    expect(state.messages.map((m) => m.chatSeq)).toEqual([7, 9, 10, 11]);
    expect(state.safeRecoveryCursor).toBe(11);
    expect(state.unreadCount).toBe(0);
  });

  it('handles deleted-message sequence gaps and ignores duplicate WS frames', () => {
    let state = createInitialFanChatState('demo');
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 1 })],
      hasOlder: false,
      oldestChatSeq: 1,
      safeCursor: 1,
    });

    // seq 2 was deleted on server; next message is seq 3
    state = fanChatReducer(state, {
      type: 'APPLY_WS_MESSAGE',
      message: makeChatMsg({ chatSeq: 3, author: { id: 'user-2', name: 'Riya' } }),
      currentUserId: 'user-1',
      isChatVisible: false,
    });
    // Duplicate seq 3
    state = fanChatReducer(state, {
      type: 'APPLY_WS_MESSAGE',
      message: makeChatMsg({ chatSeq: 3, author: { id: 'user-2', name: 'Riya' } }),
      currentUserId: 'user-1',
      isChatVisible: false,
    });

    expect(state.messages.map((m) => m.chatSeq)).toEqual([1, 3]);
    expect(state.unreadCount).toBe(1);
    expect(state.firstUnreadSeq).toBe(3);
    expect(state.safeRecoveryCursor).toBe(3);
  });

  it('handles chat_reset and rejects stale pre-reset epoch responses', () => {
    let state = createInitialFanChatState('demo');
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 50 })],
      hasOlder: true,
      oldestChatSeq: 50,
      safeCursor: 50,
    });

    state = fanChatReducer(state, { type: 'CHAT_RESET_START', latestChatSeq: 10 });
    expect(state.epoch).toBe(1);
    expect(state.messages).toEqual([]);
    expect(state.safeRecoveryCursor).toBe(10);

    // Stale pre-reset response from epoch 0 must be ignored
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 50 })],
      hasOlder: true,
      oldestChatSeq: 50,
      safeCursor: 50,
    });
    expect(state.messages).toEqual([]);
    expect(state.epoch).toBe(1);
  });

  it('deduplicates POST before WS and WS before POST, preserving identical text with distinct IDs, and never advancing safeRecoveryCursor on POST alone', () => {
    let state = createInitialFanChatState('demo');
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: [makeChatMsg({ chatSeq: 5 })],
      hasOlder: false,
      oldestChatSeq: 5,
      safeCursor: 5,
    });

    // POST resolves with seq 7 before seq 6 arrives via WS
    const postMsg = makeChatMsg({ id: 'uuid-7', chatSeq: 7, text: 'Six!' });
    state = fanChatReducer(state, { type: 'APPLY_POST_MESSAGE', message: postMsg });
    expect(state.safeRecoveryCursor).toBe(5);

    // WS delivers seq 7 -> deduplicated
    state = fanChatReducer(state, {
      type: 'APPLY_WS_MESSAGE',
      message: postMsg,
      currentUserId: 'user-1',
      isChatVisible: true,
    });
    expect(state.messages.filter((m) => m.id === 'uuid-7')).toHaveLength(1);

    // Identical text from same user with a new ID and seq 8 is preserved
    const secondIdentical = makeChatMsg({ id: 'uuid-8', chatSeq: 8, text: 'Six!' });
    state = fanChatReducer(state, {
      type: 'APPLY_WS_MESSAGE',
      message: secondIdentical,
      currentUserId: 'user-1',
      isChatVisible: true,
    });
    expect(state.messages.filter((m) => m.text === 'Six!')).toHaveLength(2);
    expect(state.unreadCount).toBe(0);
  });

  it('clears unread count on MARK_READ and trims window safely', () => {
    let state = createInitialFanChatState('demo');
    const initialBatch = Array.from({ length: MAX_WINDOW_CHAT_MESSAGES + 10 }, (_, idx) =>
      makeChatMsg({ chatSeq: idx + 1, author: { id: 'user-2', name: 'Riya' } }),
    );
    state = fanChatReducer(state, {
      type: 'INITIAL_LOAD_SUCCESS',
      epoch: 0,
      messages: initialBatch,
      hasOlder: false,
      oldestChatSeq: 1,
      safeCursor: MAX_WINDOW_CHAT_MESSAGES + 10,
    });

    state = fanChatReducer(state, {
      type: 'APPLY_WS_MESSAGE',
      message: makeChatMsg({ chatSeq: MAX_WINDOW_CHAT_MESSAGES + 11, author: { id: 'user-2', name: 'Riya' } }),
      currentUserId: 'user-1',
      isChatVisible: false,
    });
    expect(state.unreadCount).toBe(1);

    state = fanChatReducer(state, { type: 'MARK_READ' });
    expect(state.unreadCount).toBe(0);
    expect(state.firstUnreadSeq).toBeNull();

    state = fanChatReducer(state, { type: 'TRIM_TO_WINDOW' });
    expect(state.messages).toHaveLength(MAX_WINDOW_CHAT_MESSAGES);
    expect(state.hasOlder).toBe(true);
  });
});

describe('Chat Input Validation, Unicode Code Points & Helpers', () => {
  it.each([
    ['', false],
    ['   \n\t  ', false],
    ['\u200B\u200D\uFEFF', false],
    ['Hello\x00World', false],
    ['🔥🏏', true],
    ['क्या शॉट था! शानदार छक्का 🏏', true],
    ['Kya shot tha bhai!', true],
    ['a'.repeat(300), true],
    ['🏏'.repeat(300), true], // 300 code points (600 UTF-16 code units)
    ['🏏'.repeat(301), false],
  ])('validates draft %# -> %s', (input, expectedValid) => {
    expect(validateChatDraft(input).valid).toBe(expectedValid);
  });

  it('counts Unicode code points accurately', () => {
    expect(normalizeChatInput('  🏏🔥  ').codePointLength).toBe(2);
  });

  it('inserts reactions at cursor without exceeding 300 code points', () => {
    const res = insertReactionAtCursor('Great shot!', ' 🔥', 5, 5);
    expect(res.inserted).toBe(true);
    expect(res.text).toBe('Great 🔥 shot!');

    const full = 'a'.repeat(300);
    expect(insertReactionAtCursor(full, '🔥', 300, 300).inserted).toBe(false);
  });

  it('formats unread badge and groups consecutive messages within 2 minutes', () => {
    expect(formatUnreadBadgeCount(0)).toBe('');
    expect(formatUnreadBadgeCount(5)).toBe('5');
    expect(formatUnreadBadgeCount(120)).toBe('99+');

    const m1 = makeChatMsg({ chatSeq: 1, createdAt: '2026-12-22T12:00:00.000Z' });
    const m2 = makeChatMsg({ chatSeq: 2, createdAt: '2026-12-22T12:01:30.000Z' });
    const m3 = makeChatMsg({ chatSeq: 3, createdAt: '2026-12-22T12:05:00.000Z' });
    expect(shouldGroupMessages(m1, m2, null)).toBe(true);
    expect(shouldGroupMessages(m1, m2, 2)).toBe(false);
    expect(shouldGroupMessages(m2, m3, null)).toBe(false);
  });
});

it('counts an earlier unread socket message even after a newer POST succeeds', () => {
  let state = fanChatReducer(createInitialFanChatState('demo'), {
    type: 'INITIAL_LOAD_SUCCESS', epoch: 0, messages: [],
    hasOlder: false, oldestChatSeq: null, safeCursor: 5,
  });
  state = fanChatReducer(state, {
    type: 'APPLY_POST_MESSAGE', message: makeChatMsg({ chatSeq: 7, id: 'own' }),
  });
  const delivery = {
    type: 'APPLY_WS_MESSAGE' as const,
    message: makeChatMsg({ chatSeq: 6, id: 'other', author: { id: 'fan', name: 'Fan' } }),
    currentUserId: 'me', isChatVisible: false,
  };
  state = fanChatReducer(fanChatReducer(state, delivery), delivery);
  expect(state.unreadCount).toBe(1);
  expect(state.safeRecoveryCursor).toBe(6);
  expect(state.messages.map(m => m.chatSeq)).toEqual([6, 7]);
});

it('keeps a live message visible when initial history fails', () => {
  const state = fanChatReducer(createInitialFanChatState('demo'), {
    type: 'INITIAL_LOAD_ERROR', epoch: 0, message: 'Unavailable',
  });
  const next = fanChatReducer(state, {
    type: 'APPLY_WS_MESSAGE', message: makeChatMsg({ chatSeq: 42 }),
    currentUserId: null, isChatVisible: true,
  });
  expect(next.messages.map(m => m.chatSeq)).toEqual([42]);
  expect(next.safeRecoveryCursor).toBeNull();
});

it('recovers chat history without animating or counting it as new live activity', () => {
  const initial = fanChatReducer(createInitialFanChatState('demo'), {
    type: 'INITIAL_LOAD_SUCCESS', epoch: 0, messages: [],
    hasOlder: false, oldestChatSeq: null, safeCursor: 5,
  });
  const recovered = fanChatReducer(initial, {
    type: 'APPLY_WS_MESSAGE', message: makeChatMsg({ chatSeq: 6, id: 'recovered' }),
    currentUserId: 'me', isChatVisible: false, isReplay: true,
  });
  expect(recovered.safeRecoveryCursor).toBe(6);
  expect(recovered.unreadCount).toBe(0);
  expect(recovered.lastAnimatedChatSeq).toBe(initial.lastAnimatedChatSeq);
  expect(recovered.messages.map((message) => message.chatSeq)).toEqual([6]);
});
