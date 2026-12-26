import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskComposer } from '../src/components/ask/AskComposer';
import { ASK_MAX_QUESTION_LENGTH, askMatchQuestion } from '../src/services/ask';
import {
  AskVoiceController,
  detectVoiceSupport,
  mergeVoiceFinals,
  type VoiceRecognitionAdapter,
  type VoiceResultEventLike,
  type VoiceStatus,
} from '../src/utils/askVoice';

class FakeRecognition implements VoiceRecognitionAdapter {
  lang = '';
  interimResults = false;
  continuous = false;
  maxAlternatives = 0;
  onresult: VoiceRecognitionAdapter['onresult'] = null;
  onerror: VoiceRecognitionAdapter['onerror'] = null;
  onend: VoiceRecognitionAdapter['onend'] = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  start(): void {
    this.started += 1;
  }
  stop(): void {
    this.stopped += 1;
    this.onend?.();
  }
  abort(): void {
    this.aborted += 1;
  }
  emit(event: VoiceResultEventLike): void {
    this.onresult?.(event);
  }
  emitError(error: string): void {
    this.onerror?.({ error });
  }
  private cumulativeResults: ReturnType<FakeRecognition['item']>[] = [];
  // Emit the real Chrome result shape: alternatives are index-accessed
  // (result[0].transcript), there is no `.alternatives` array, and `results`
  // is a cumulative list from index 0..length-1.
  private item(isFinal: boolean, transcript: string) {
    return Object.assign([{ transcript }], { isFinal, length: 1 });
  }
  interim(resultIndex: number, transcript: string): void {
    this.cumulativeResults[resultIndex] = this.item(false, transcript);
    this.emit({ resultIndex, results: this.cumulativeResults.slice() });
  }
  final(resultIndex: number, transcript: string): void {
    this.cumulativeResults[resultIndex] = this.item(true, transcript);
    this.emit({ resultIndex, results: this.cumulativeResults.slice() });
  }
}

function harness(initialDraft = '') {
  let draft = initialDraft;
  const interims: string[] = [];
  const statuses: Array<{ status: VoiceStatus; error: string | null }> = [];
  const controller = new AskVoiceController({
    getDraft: () => draft,
    setDraft: (value) => {
      draft = value;
    },
    maxLength: ASK_MAX_QUESTION_LENGTH,
    timeoutMs: 0,
    onInterim: (text) => interims.push(text),
    onStatus: (status, error) => statuses.push({ status, error }),
  });
  return {
    controller,
    interims,
    statuses,
    get draft() {
      return draft;
    },
    setDraft(value: string) {
      draft = value;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('voice support detection', () => {
  it('accepts standard and vendor-prefixed constructors in secure contexts', () => {
    expect(detectVoiceSupport({ SpeechRecognition: class {}, isSecureContext: true }).supported).toBe(true);
    expect(detectVoiceSupport({ webkitSpeechRecognition: class {}, isSecureContext: true }).supported).toBe(true);
  });

  it('rejects missing constructors and insecure contexts without throwing', () => {
    expect(detectVoiceSupport(undefined).supported).toBe(false);
    expect(detectVoiceSupport({ isSecureContext: true }).supported).toBe(false);
    const insecure = detectVoiceSupport({ SpeechRecognition: class {}, isSecureContext: false });
    expect(insecure.supported).toBe(false);
    expect(insecure.reason).toContain('HTTPS');
  });
});

describe('mergeVoiceFinals', () => {
  it('joins by index once, preserving existing text and spacing', () => {
    const finals = new Map([
      [1, 'the score?'],
      [0, 'What is'],
    ]);
    expect(mergeVoiceFinals('Tell me', finals)).toBe('Tell me What is the score?');
    expect(mergeVoiceFinals('Tell me ', finals)).toBe('Tell me What is the score?');
    expect(mergeVoiceFinals('', finals)).toBe('What is the score?');
  });
});

describe('AskVoiceController with a fake adapter', () => {
  it('shows interim separately and merges each final exactly once', () => {
    const h = harness('Who');
    const fake = new FakeRecognition();
    expect(h.controller.start(fake)).toBe(true);
    expect(h.controller.start(new FakeRecognition())).toBe(false); // repeated tap ignored
    expect(fake.lang).toBe('en-IN');

    fake.interim(0, 'scored');
    expect(h.draft).toBe('Who');
    expect(h.interims.at(-1)).toBe('scored');

    fake.final(0, 'scored the most runs?');
    fake.final(0, 'scored the most runs?'); // repeated final event
    expect(h.draft).toBe('Who scored the most runs?');

    fake.final(1, 'In this innings.');
    expect(h.draft).toBe('Who scored the most runs? In this innings.');
    h.controller.stop();
    expect(h.draft).toBe('Who scored the most runs? In this innings.');
    expect(h.controller.isActive).toBe(false);
  });

  it('stop finalizes pending interim text without submitting', () => {
    const h = harness('');
    const fake = new FakeRecognition();
    h.controller.start(fake);
    fake.interim(0, 'current run rate');
    h.controller.stop();
    expect(fake.stopped).toBe(1);
    expect(h.draft).toBe('current run rate');
  });

  it('cancel restores the exact prior draft and ignores late adapter events', () => {
    const h = harness('typed question?');
    const fake = new FakeRecognition();
    h.controller.start(fake);
    fake.final(0, 'dictated extra');
    expect(h.draft).toBe('typed question? dictated extra');

    h.controller.cancel();
    expect(fake.aborted).toBe(1);
    expect(h.draft).toBe('typed question?');

    fake.final(1, 'stale words');
    expect(h.draft).toBe('typed question?');
  });

  it('never overwrites a manual edit made while listening', () => {
    const h = harness('Who');
    const fake = new FakeRecognition();
    h.controller.start(fake);
    fake.final(0, 'scored?');
    expect(h.draft).toBe('Who scored?');

    h.setDraft('Who took wickets');
    fake.final(0, 'scored?'); // stale repeat of a consumed index
    fake.final(1, 'in the powerplay?');
    expect(h.draft).toBe('Who took wickets in the powerplay?');
  });

  it('keeps recognised finals and reports a friendly error on permission denial', () => {
    const h = harness('');
    const fake = new FakeRecognition();
    h.controller.start(fake);
    fake.final(0, 'top scorer?');
    fake.emitError('not-allowed');
    expect(h.draft).toBe('top scorer?');
    expect(h.statuses.at(-1)).toEqual({ status: 'error', error: 'permission_denied' });
    expect(h.controller.isActive).toBe(false);
  });

  it('does not silently truncate text beyond the question length limit', () => {
    const h = harness('a'.repeat(ASK_MAX_QUESTION_LENGTH - 5));
    const fake = new FakeRecognition();
    h.controller.start(fake);
    fake.final(0, '0123456789');
    h.controller.stop();
    expect(h.draft.length).toBeGreaterThan(ASK_MAX_QUESTION_LENGTH);
    expect(h.draft.endsWith('0123456789')).toBe(true);
  });

  it('times out an idle session and finalizes what was recognised', () => {
    vi.useFakeTimers();
    let draft = '';
    const statuses: string[] = [];
    const controller = new AskVoiceController({
      getDraft: () => draft,
      setDraft: (value) => {
        draft = value;
      },
      maxLength: ASK_MAX_QUESTION_LENGTH,
      timeoutMs: 1_000,
      onStatus: (status, error) => statuses.push(error ? `${status}:${error}` : status),
    });
    const fake = new FakeRecognition();
    controller.start(fake);
    fake.final(0, 'current score?');
    vi.advanceTimersByTime(1_000);
    expect(fake.stopped).toBe(1);
    expect(draft).toBe('current score?');
    expect(statuses).toContain('error:timeout');
  });
});

describe('AskComposer voice UI', () => {
  const baseProps = {
    draft: '',
    onChangeDraft: () => undefined,
    onSubmit: () => undefined,
    isPending: false,
    cooldownSecondsLeft: 0,
    contextPlayerName: null,
    onClearContext: () => undefined,
    onCancelPending: () => undefined,
  };

  it('renders a dictate button when recognition is available and typing stays enabled', () => {
    const html = renderToStaticMarkup(
      createElement(AskComposer, { ...baseProps, recognitionFactory: () => new FakeRecognition() }),
    );
    expect(html).toContain('Dictate a question');
    expect(html).toContain('Ask about this match...');
  });

  it('renders an explained unavailable dictate button when unsupported', () => {
    const html = renderToStaticMarkup(createElement(AskComposer, baseProps));
    expect(html).toContain('Dictate a question');
    expect(html).toContain('unavailable');
  });

  it('flags over-limit text instead of hiding it and cannot send while listening', () => {
    const html = renderToStaticMarkup(
      createElement(AskComposer, {
        ...baseProps,
        draft: 'x'.repeat(ASK_MAX_QUESTION_LENGTH + 3),
        recognitionFactory: () => new FakeRecognition(),
      }),
    );
    expect(html).toContain('character');
    expect(html).toContain(`${ASK_MAX_QUESTION_LENGTH + 3}/${ASK_MAX_QUESTION_LENGTH}`);
  });

  it('routes a reviewed dictated question through the normal Ask service exactly once', async () => {
    const h = harness('prefill ');
    const fake = new FakeRecognition();
    h.controller.start(fake);
    fake.final(0, 'who is the top scorer?');
    h.controller.stop();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          answer: 'Top scorer answer.',
          status: 'answered',
          intent: 'TOP_SCORER',
          matchId: 'demo',
          cycleNumber: 1,
          innings: 1,
          asOfSeq: 1,
          evidence: [],
          suggestions: [],
          source: 'match_data',
          interpretation: 'deterministic',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const response = await askMatchQuestion({ matchId: 'demo', question: h.draft });
    expect(response.answer).toBe('Top scorer answer.');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}')) as { question?: string };
    expect(body.question).toBe('prefill who is the top scorer?');
  });

  it('does not duplicate earlier phrases when Chrome emits cumulative SpeechRecognitionResultList', () => {
    const fake = new FakeRecognition();
    const h = harness('');
    expect(h.controller.start(fake)).toBe(true);
    fake.final(0, 'Tell me about');
    fake.final(1, "today's");
    fake.final(2, 'moments');
    expect(h.draft).toBe("Tell me about today's moments");
  });
});
