import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AskEvidenceRenderer } from '../src/components/ask/AskEvidenceRenderer';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/services/api';
import {
  ASK_MAX_QUESTION_LENGTH,
  askMatchQuestion,
  validateAskMatchResponse,
} from '../src/services/ask';
import type { AskMatchResponse, ConversationTurn } from '../src/types/ask';
import {
  MAX_ASK_TURNS,
  askConversationReducer,
  createInitialAskState,
} from '../src/utils/askConversationReducer';
import { computeAskFreshness } from '../src/utils/askFreshness';
import {
  deriveMatchPhaseKey,
  getStarterQuestionsForPhase,
  sanitizeSuggestions,
} from '../src/utils/askSuggestions';

function makeResponse(overrides: Partial<AskMatchResponse> = {}): AskMatchResponse {
  return {
    answer: 'India are 142/4 after 16.2 overs.',
    status: 'answered',
    intent: 'CURRENT_SCORE',
    matchId: 'demo',
    cycleNumber: 3,
    innings: 1,
    asOfSeq: 98,
    evidence: [
      {
        type: 'team',
        label: 'India',
        stats: [
          { label: 'Score', value: '142/4' },
          { label: 'Overs', value: '16.2' },
        ],
      },
    ],
    suggestions: ['Who is the top scorer?', 'What is the current run rate?'],
    source: 'match_data',
    interpretation: 'gemini',
    context: { cycleNumber: 3, teamId: 'india', innings: 1 },
    ...overrides,
  };
}

function makePendingTurn(id: string, question = 'Who is the top scorer?'): ConversationTurn {
  return {
    id,
    matchId: 'demo',
    question,
    submittedAt: '2026-12-23T10:00:00.000Z',
    submittedCycleNumber: 3,
    status: 'pending',
  };
}

describe('ask service validation', () => {
  it('validates a well-formed AskMatchResponse with all 7 evidence card types', () => {
    const raw = makeResponse({
      evidence: [
        { type: 'player', label: 'Virat Kohli', stats: [{ label: 'Runs', value: '64' }] },
        { type: 'team', label: 'India', stats: [{ label: 'Score', value: '142/4' }] },
        { type: 'comparison', label: 'Powerplay', stats: [{ label: 'IND', value: '52/1' }] },
        { type: 'delivery', label: '16.2', stats: [{ label: 'Result', value: 'FOUR' }] },
        { type: 'over', label: 'Over 16', stats: [{ label: 'Runs', value: '14' }] },
        { type: 'partnership', label: '4th Wicket', stats: [{ label: 'Runs', value: '48' }] },
        { type: 'stat', label: 'Run Rate', stats: [{ label: 'CRR', value: '8.70' }] },
      ],
      suggestions: ['  Next? ', 'Next?', ''],
    });

    const parsed = validateAskMatchResponse(raw, 'demo');
    expect(parsed).not.toBeNull();
    expect(parsed?.evidence).toHaveLength(7);
    expect(parsed?.suggestions).toEqual(['Next?']);
  });

  it('rejects malformed or mismatched matchId payloads', () => {
    expect(validateAskMatchResponse(null, 'demo')).toBeNull();
    expect(validateAskMatchResponse({ ...makeResponse(), matchId: 'other' }, 'demo')).toBeNull();
    expect(validateAskMatchResponse({ ...makeResponse(), answer: '   ' }, 'demo')).toBeNull();
    expect(validateAskMatchResponse({ ...makeResponse(), status: 'bogus' }, 'demo')).toBeNull();
    expect(validateAskMatchResponse({ ...makeResponse(), asOfSeq: -1 }, 'demo')).toBeNull();
  });

  it('rejects empty or overlong questions locally before calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(askMatchQuestion({ matchId: 'demo', question: '   ' })).rejects.toBeInstanceOf(
      ApiError,
    );
    await expect(
      askMatchQuestion({ matchId: 'demo', question: 'a'.repeat(ASK_MAX_QUESTION_LENGTH + 1) }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('askConversationReducer', () => {
  it('handles submit start, success, error, and cancellation cleanly', () => {
    let state = createInitialAskState('demo', 3);
    const turn = makePendingTurn('t1');

    state = askConversationReducer(state, { type: 'SUBMIT_START', turn });
    expect(state.pendingTurnId).toBe('t1');
    expect(state.turns).toHaveLength(1);

    const response = makeResponse({ context: { cycleNumber: 3, playerId: 'ind-kohli' } });
    state = askConversationReducer(state, { type: 'SUBMIT_SUCCESS', turnId: 't1', response });
    expect(state.pendingTurnId).toBeNull();
    expect(state.turns[0]?.status).toBe('complete');
    expect(state.activeContext?.playerId).toBe('ind-kohli');

    const turn2 = makePendingTurn('t2', 'How many sixes?');
    state = askConversationReducer(state, { type: 'SUBMIT_START', turn: turn2 });
    state = askConversationReducer(state, { type: 'CANCEL_PENDING', turnId: 't2' });
    expect(state.pendingTurnId).toBeNull();
    expect(state.turns[1]?.status).toBe('cancelled');

    const turn3 = makePendingTurn('t3', 'Economy rate?');
    state = askConversationReducer(state, { type: 'SUBMIT_START', turn: turn3 });
    state = askConversationReducer(state, {
      type: 'SUBMIT_ERROR',
      turnId: 't3',
      error: { kind: 'timeout', message: 'Timed out', retryable: true },
    });
    expect(state.pendingTurnId).toBeNull();
    expect(state.turns[2]?.status).toBe('error');
  });

  it('clears stale cycle-specific context on cycle rollover while preserving history', () => {
    let state = createInitialAskState('demo', 3);
    state = askConversationReducer(state, { type: 'SUBMIT_START', turn: makePendingTurn('t1') });
    state = askConversationReducer(state, {
      type: 'SUBMIT_SUCCESS',
      turnId: 't1',
      response: makeResponse({ context: { cycleNumber: 3, playerId: 'ind-kohli' } }),
    });
    expect(state.activeContext?.playerId).toBe('ind-kohli');

    state = askConversationReducer(state, { type: 'SYNC_CYCLE', cycleNumber: 4 });
    expect(state.activeCycleNumber).toBe(4);
    expect(state.activeContext).toBeNull();
    expect(state.turns).toHaveLength(1);
  });

  it('bounds conversation turns to MAX_ASK_TURNS without dropping the active pending turn', () => {
    let state = createInitialAskState('demo', 3);
    for (let i = 0; i < MAX_ASK_TURNS + 5; i += 1) {
      const id = `t-${i}`;
      state = askConversationReducer(state, { type: 'SUBMIT_START', turn: makePendingTurn(id, `Q${i}`) });
      state = askConversationReducer(state, {
        type: 'SUBMIT_SUCCESS',
        turnId: id,
        response: makeResponse(),
      });
    }
    expect(state.turns).toHaveLength(MAX_ASK_TURNS);
    expect(state.turns[0]?.id).toBe('t-5');
  });
});

describe('computeAskFreshness', () => {
  it('classifies current, newer_deliveries, catching_up, previous_cycle, offline, and completed', () => {
    expect(
      computeAskFreshness({
        responseCycleNumber: 3,
        responseAsOfSeq: 50,
        activeCycleNumber: 3,
        visibleSeq: 50,
        connectionStatus: 'live',
      }).kind,
    ).toBe('current');

    const newer = computeAskFreshness({
      responseCycleNumber: 3,
      responseAsOfSeq: 50,
      activeCycleNumber: 3,
      visibleSeq: 54,
      connectionStatus: 'live',
    });
    expect(newer.kind).toBe('newer_deliveries');
    expect(newer.newerCount).toBe(4);
    expect(newer.canRefresh).toBe(true);

    expect(
      computeAskFreshness({
        responseCycleNumber: 3,
        responseAsOfSeq: 50,
        activeCycleNumber: 3,
        visibleSeq: 50,
        connectionStatus: 'reconnecting',
      }).kind,
    ).toBe('catching_up');

    expect(
      computeAskFreshness({
        responseCycleNumber: 2,
        responseAsOfSeq: 120,
        activeCycleNumber: 3,
        visibleSeq: 10,
        connectionStatus: 'live',
      }).kind,
    ).toBe('previous_cycle');

    expect(
      computeAskFreshness({
        responseCycleNumber: 3,
        responseAsOfSeq: 50,
        activeCycleNumber: 3,
        visibleSeq: 50,
        connectionStatus: 'offline',
      }).kind,
    ).toBe('offline');

    expect(
      computeAskFreshness({
        responseCycleNumber: 3,
        responseAsOfSeq: 120,
        activeCycleNumber: 3,
        visibleSeq: 120,
        connectionStatus: 'live',
        matchStatus: 'completed',
      }).kind,
    ).toBe('completed');
  });
});

describe('askSuggestions', () => {
  it('derives phase keys and sanitizes follow-up suggestions', () => {
    expect(deriveMatchPhaseKey(null, null)).toBe('pre_match');
    expect(getStarterQuestionsForPhase('chase')).toHaveLength(4);
    expect(
      sanitizeSuggestions(
        ['Who is the top scorer?', 'Who is the top scorer?', 'How many sixes?'],
        'who is the top scorer?',
        false,
      ),
    ).toEqual(['How many sixes?']);
  });
});

describe('Ask the Match UI safeguards', () => {
  it('discards malformed cards without losing the answer or rendering untrusted markup', () => {
    const valid = makeResponse();
    const parsed = validateAskMatchResponse({
      ...valid,
      context: { cycleNumber: 2, playerId: 'IND-01' },
      evidence: [
        { type: 'player', label: 'A', stats: [null] },
        { type: 'player', label: 'A', sublabel: {}, stats: [] },
        { type: 'stat', label: 'A', stats: [{ label: 'X', value: {} }] },
        { type: 'future', label: '<script>', stats: [{ label: 'Score', value: '19/1' }] },
      ],
    }, 'demo');
    expect(parsed?.answer).toBe(valid.answer);
    expect(parsed?.context).toBeUndefined();
    expect(parsed?.evidence).toHaveLength(1);
    const html = renderToStaticMarkup(createElement(AskEvidenceRenderer, { evidence: parsed!.evidence }));
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('19/1');
    expect(validateAskMatchResponse({ ...valid, asOfSeq: 1.5 }, 'demo')).toBeNull();
  });

  it.each(['team', 'player', 'comparison', 'delivery', 'over', 'stat', 'partnership'])(
    'renders supplied values for the %s card', (type) => {
      const html = renderToStaticMarkup(createElement(AskEvidenceRenderer, {
        evidence: [{ type, label: 'A & B', stats: [
          { label: 'Runs', value: '24' }, { label: 'Balls', value: '9' },
        ] }],
      }));
      expect(html).toContain('24');
      expect(html).toContain('>9');
    },
  );

  it('does not substitute zero runs for missing partnership data', () => {
    const html = renderToStaticMarkup(createElement(AskEvidenceRenderer, {
      evidence: [{ type: 'partnership', label: 'A & B', stats: [{ label: 'Balls', value: '7' }] }],
    }));
    expect(html).toContain('>7');
    expect(html).not.toContain('>0');
  });

  it('keeps a late answer as history without reviving player context', () => {
    const turn = makePendingTurn('late');
    let state = askConversationReducer(createInitialAskState('demo', 3), { type: 'SUBMIT_START', turn });
    state = askConversationReducer(state, { type: 'SYNC_CYCLE', cycleNumber: 4 });
    state = askConversationReducer(state, {
      type: 'SUBMIT_SUCCESS', turnId: turn.id,
      response: makeResponse({ context: { cycleNumber: 3, playerId: 'IND-01' } }),
    });
    expect(state.activeContext).toBeNull();
    expect(state.turns[0]?.response?.cycleNumber).toBe(3);
    expect(sanitizeSuggestions(['What is their strike rate?'], '', false)).toEqual([]);
  });

  it('tracks delivery age without claiming freshness while connecting or between cycles', () => {
    const snapshot = { responseCycleNumber: 3, activeCycleNumber: 3, responseAsOfSeq: 18,
      visibleSeq: 21, connectionStatus: 'live' as const };
    expect(computeAskFreshness(snapshot)).toMatchObject({ newerCount: 3, canRefresh: true });
    expect(computeAskFreshness({ ...snapshot, connectionStatus: 'connecting' }).kind).toBe('catching_up');
    expect(computeAskFreshness({ ...snapshot, activeCycleNumber: 2 }).kind).toBe('catching_up');
    expect(computeAskFreshness({ ...snapshot, activeCycleNumber: null }).canRefresh).toBe(false);
  });
});
