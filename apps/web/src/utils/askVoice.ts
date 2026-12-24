// Voice input for Ask the Match (Session 6.7).
// Pure, framework-free session controller so the merge/cancel/stale-event
// logic is unit-testable with a fake recognition adapter. The React hook
// (useAskVoiceInput) only wires this to the browser SpeechRecognition.

export const ASK_VOICE_TIMEOUT_MS = 60_000;
export const ASK_VOICE_DISCLOSURE_KEY = 'krikbuzz:voice-disclosure-acknowledged';
export const ASK_VOICE_LANGUAGE = 'en-IN';

export type VoiceStatus = 'idle' | 'listening' | 'stopping' | 'error';

export type VoiceErrorKind =
  | 'permission_denied'
  | 'no_microphone'
  | 'no_speech'
  | 'network'
  | 'service'
  | 'timeout'
  | 'unsupported'
  | 'unknown';

export interface VoiceAlternative {
  readonly transcript: string;
}

export interface VoiceResultItem {
  readonly isFinal: boolean;
  // Real browsers expose alternatives index-style (result[0].transcript);
  // `alternatives` is accepted too so simple fakes can use either shape.
  readonly alternatives?: readonly VoiceAlternative[];
  readonly 0?: VoiceAlternative;
  readonly length?: number;
}

export interface VoiceResultEventLike {
  readonly resultIndex: number;
  readonly results: readonly VoiceResultItem[];
}

export interface VoiceErrorEventLike {
  readonly error: string;
}

/** Minimal structural subset of the Web Speech API we depend on. */
export interface VoiceRecognitionAdapter {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: VoiceResultEventLike) => void) | null;
  onerror: ((event: VoiceErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type VoiceRecognitionCtor = new () => VoiceRecognitionAdapter;

export interface VoiceSupportInfo {
  readonly supported: boolean;
  readonly reason: string | null;
}

interface RecognitionWindowShape {
  readonly SpeechRecognition?: unknown;
  readonly webkitSpeechRecognition?: unknown;
  readonly isSecureContext?: boolean;
}

/** Detect native (incl. vendor-prefixed) recognition in a secure context. */
export function detectVoiceSupport(win: RecognitionWindowShape | undefined): VoiceSupportInfo {
  if (!win) return { supported: false, reason: 'Voice input is not available in this browser.' };
  const ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  if (typeof ctor !== 'function') {
    return { supported: false, reason: 'Voice input is not supported in this browser. You can type instead.' };
  }
  if (win.isSecureContext === false) {
    return { supported: false, reason: 'Voice input needs a secure (HTTPS) connection. You can type instead.' };
  }
  return { supported: true, reason: null };
}

export function getBrowserRecognitionCtor(
  win: RecognitionWindowShape | undefined,
): VoiceRecognitionCtor | null {
  if (!win) return null;
  const ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as VoiceRecognitionCtor) : null;
}

export function mapVoiceError(raw: string): VoiceErrorKind {
  switch (raw) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'permission_denied';
    case 'audio-capture':
      return 'no_microphone';
    case 'no-speech':
      return 'no_speech';
    case 'network':
      return 'network';
    case 'aborted':
      return 'unknown';
    default:
      return 'service';
  }
}

export function voiceErrorMessage(kind: VoiceErrorKind): string {
  switch (kind) {
    case 'permission_denied':
      return 'Microphone access was denied. Allow microphone permission, or type your question.';
    case 'no_microphone':
      return 'No microphone was found. You can type your question instead.';
    case 'no_speech':
      return 'No speech was detected. Try again, or type your question.';
    case 'network':
      return 'Voice recognition needs a network connection. You can type your question instead.';
    case 'timeout':
      return 'Listening timed out. Anything recognised so far is in the box — review it before sending.';
    case 'unsupported':
      return 'Voice input is not supported in this browser. You can type instead.';
    case 'service':
      return 'The speech recognition service reported an error. You can type your question instead.';
    default:
      return 'Voice input stopped unexpectedly. You can type your question instead.';
  }
}

/** Join the pre-existing draft with recognised final segments, once each. */
export function mergeVoiceFinals(base: string, finalsByIndex: ReadonlyMap<number, string>): string {
  const segments = [...finalsByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, text]) => text.trim())
    .filter((text) => text.length > 0);
  if (segments.length === 0) return base;
  const joined = segments.join(' ');
  if (base.length === 0) return joined;
  return base.endsWith(' ') || base.endsWith('\n') ? `${base}${joined}` : `${base} ${joined}`;
}

export interface AskVoiceControllerDeps {
  readonly getDraft: () => string;
  readonly setDraft: (value: string) => void;
  readonly maxLength: number;
  readonly onInterim?: (interim: string) => void;
  readonly onStatus?: (status: VoiceStatus, error: VoiceErrorKind | null) => void;
  readonly timeoutMs?: number;
}

type TimerHandle = ReturnType<typeof setTimeout>;

/**
 * One active recognition session at a time. Finals are merged by result
 * index exactly once; events from a superseded adapter are ignored; manual
 * edits rebase the base draft instead of being overwritten by stale results.
 */
export class AskVoiceController {
  private readonly deps: AskVoiceControllerDeps;
  private adapter: VoiceRecognitionAdapter | null = null;
  private sessionId = 0;
  private baseDraft = '';
  private finals = new Map<number, string>();
  private interimByIndex = new Map<number, string>();
  private lastEmitted = '';
  private rebasedThroughIndex = -1;
  private stopping = false;
  private timedOut = false;
  private timer: TimerHandle | null = null;

  constructor(deps: AskVoiceControllerDeps) {
    this.deps = deps;
  }

  get isActive(): boolean {
    return this.adapter !== null;
  }

  /** Returns false (no-op) when a session is already active. */
  start(adapter: VoiceRecognitionAdapter): boolean {
    if (this.adapter) return false;
    const id = ++this.sessionId;
    this.adapter = adapter;
    this.baseDraft = this.deps.getDraft();
    this.lastEmitted = this.baseDraft;
    this.finals = new Map();
    this.interimByIndex = new Map();
    this.rebasedThroughIndex = -1;
    this.stopping = false;
    this.timedOut = false;

    adapter.lang = ASK_VOICE_LANGUAGE;
    adapter.interimResults = true;
    adapter.continuous = true;
    adapter.maxAlternatives = 1;
    adapter.onresult = (event) => this.handleResult(id, adapter, event);
    adapter.onerror = (event) => this.handleError(id, adapter, event);
    adapter.onend = () => this.handleEnd(id, adapter);

    this.emitStatus('listening');
    try {
      adapter.start();
    } catch {
      this.handleError(id, adapter, { error: 'audio-capture' });
      return false;
    }
    const timeout = this.deps.timeoutMs ?? ASK_VOICE_TIMEOUT_MS;
    if (timeout > 0) {
      this.clearTimer();
      this.timer = setTimeout(() => {
        if (this.adapter === adapter) {
          this.timedOut = true;
          this.stop();
        }
      }, timeout);
    }
    return true;
  }

  /** Stop finalizes any pending interim text into the draft. Never submits. */
  stop(): void {
    if (!this.adapter || this.stopping) return;
    this.stopping = true;
    this.emitStatus('stopping');
    try {
      this.adapter.stop();
    } catch {
      this.finishSession(this.adapter);
    }
  }

  /** Cancel restores the exact draft from before this session started. */
  cancel(): void {
    const adapter = this.adapter;
    if (!adapter) return;
    this.sessionId += 1; // invalidate late events from this adapter
    this.teardown();
    try {
      adapter.abort();
    } catch {
      // Adapter already gone; cancellation still applies locally.
    }
    this.adapter = null;
    this.deps.setDraft(this.baseDraft);
    this.deps.onInterim?.('');
    this.emitStatus('idle');
  }

  private handleResult(id: number, adapter: VoiceRecognitionAdapter, event: VoiceResultEventLike): void {
    if (id !== this.sessionId || this.adapter !== adapter || this.stopping) return;
    this.rebaseIfManuallyEdited();

    let interimChanged = false;
    for (let offset = 0; offset < event.results.length; offset += 1) {
      const index = event.resultIndex + offset;
      const item = event.results[offset];
      if (!item) continue;
      const transcript = (item.alternatives?.[0] ?? item[0])?.transcript ?? '';
      if (item.isFinal) {
        if (index > this.rebasedThroughIndex && !this.finals.has(index)) {
          this.finals.set(index, transcript);
        }
        this.interimByIndex.delete(index);
        interimChanged = true;
      } else if (index > this.rebasedThroughIndex) {
        this.interimByIndex.set(index, transcript);
        interimChanged = true;
      }
    }

    const merged = mergeVoiceFinals(this.baseDraft, this.finals);
    if (merged !== this.lastEmitted) {
      this.lastEmitted = merged;
      this.deps.setDraft(merged);
    }
    if (interimChanged) {
      const interim = [...this.interimByIndex.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, text]) => text.trim())
        .filter((text) => text.length > 0)
        .join(' ');
      this.deps.onInterim?.(interim);
    }
  }

  private handleError(id: number, adapter: VoiceRecognitionAdapter, event: VoiceErrorEventLike): void {
    if (id !== this.sessionId || this.adapter !== adapter) return;
    if (event.error === 'aborted') return; // expected on cancel/unmount
    const kind = mapVoiceError(event.error);
    try {
      adapter.abort();
    } catch {
      // fall through to local teardown
    }
    this.finishSession(adapter);
    this.emitStatus('error', kind);
  }

  private handleEnd(id: number, adapter: VoiceRecognitionAdapter): void {
    if (id !== this.sessionId || this.adapter !== adapter) return;
    this.finishSession(adapter);
    if (this.timedOut) {
      this.emitStatus('error', 'timeout');
    } else if (this.stopping) {
      this.emitStatus('idle');
    } else {
      this.emitStatus('idle');
    }
  }

  /** Finalize pending interim segments, then release the adapter. */
  private finishSession(adapter: VoiceRecognitionAdapter): void {
    if (this.adapter !== adapter) return;
    for (const [index, text] of this.interimByIndex) {
      if (index > this.rebasedThroughIndex && !this.finals.has(index)) {
        this.finals.set(index, text);
      }
    }
    this.interimByIndex.clear();
    const merged = mergeVoiceFinals(this.baseDraft, this.finals);
    if (merged !== this.lastEmitted) {
      this.lastEmitted = merged;
      this.deps.setDraft(merged);
    }
    this.teardown();
    this.adapter = null;
    this.deps.onInterim?.('');
  }

  private teardown(): void {
    this.clearTimer();
    if (this.adapter) {
      this.adapter.onresult = null;
      this.adapter.onerror = null;
      this.adapter.onend = null;
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * If the user typed while listening, their text becomes the new base and
   * already-seen result indices are treated as consumed, so a stale final
   * can never overwrite an intentional manual edit.
   */
  private rebaseIfManuallyEdited(): void {
    const current = this.deps.getDraft();
    if (current === this.lastEmitted) return;
    const seen = [...this.finals.keys(), ...this.interimByIndex.keys()];
    this.rebasedThroughIndex = seen.length > 0 ? Math.max(this.rebasedThroughIndex, ...seen) : this.rebasedThroughIndex;
    this.finals = new Map([...this.finals].filter(([index]) => index > this.rebasedThroughIndex));
    this.baseDraft = current;
    this.lastEmitted = current;
  }

  private emitStatus(status: VoiceStatus, error: VoiceErrorKind | null = null): void {
    this.deps.onStatus?.(status, error);
  }
}
