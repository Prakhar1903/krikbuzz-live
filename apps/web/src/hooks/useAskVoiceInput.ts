import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AskVoiceController,
  ASK_VOICE_DISCLOSURE_KEY,
  detectVoiceSupport,
  getBrowserRecognitionCtor,
  voiceErrorMessage,
  type VoiceErrorKind,
  type VoiceRecognitionAdapter,
  type VoiceStatus,
} from '../utils/askVoice';

export interface UseAskVoiceInputOptions {
  readonly draft: string;
  readonly onDraftChange: (value: string) => void;
  readonly maxLength: number;
  /** Changes on match/account/cycle switches: aborts any active session. */
  readonly sessionKey: string;
  /** Test seam: synchronous factory returning a (fake) adapter, or null. */
  readonly recognitionFactory?: (() => VoiceRecognitionAdapter | null) | undefined;
  readonly onStatusAnnouncement?: ((message: string) => void) | undefined;
}

export interface UseAskVoiceInputResult {
  readonly supported: boolean;
  readonly unsupportedReason: string | null;
  readonly status: VoiceStatus;
  readonly isListening: boolean;
  readonly interimText: string;
  readonly errorMessage: string | null;
  readonly elapsedSeconds: number;
  readonly needsDisclosure: boolean;
  readonly startListening: () => void;
  readonly acknowledgeAndStart: () => void;
  readonly dismissDisclosure: () => void;
  readonly stopListening: () => void;
  readonly cancelListening: () => void;
}

function readDisclosureAcknowledged(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage.getItem(ASK_VOICE_DISCLOSURE_KEY) === '1'
    );
  } catch {
    return false;
  }
}

function writeDisclosureAcknowledged(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(ASK_VOICE_DISCLOSURE_KEY, '1');
    }
  } catch {
    // Storage unavailable (private mode): disclosure simply shows again.
  }
}

function formatAnnouncement(status: VoiceStatus, error: VoiceErrorKind | null): string {
  if (status === 'listening') return 'Listening. Speak your question, then press Stop.';
  if (status === 'stopping') return 'Finishing your dictated question.';
  if (status === 'error' && error) return voiceErrorMessage(error);
  if (status === 'idle') return 'Voice input stopped. Review the text before sending.';
  return '';
}

export function useAskVoiceInput(options: UseAskVoiceInputOptions): UseAskVoiceInputResult {
  const { draft, onDraftChange, maxLength, sessionKey, recognitionFactory, onStatusAnnouncement } =
    options;

  const support = useMemo(() => {
    if (recognitionFactory) return { supported: true, reason: null };
    const win =
      typeof window === 'undefined'
        ? undefined
        : (window as unknown as Parameters<typeof detectVoiceSupport>[0]);
    return detectVoiceSupport(win);
  }, [recognitionFactory]);

  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [errorKind, setErrorKind] = useState<VoiceErrorKind | null>(null);
  const [interimText, setInterimText] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [needsDisclosure, setNeedsDisclosure] = useState(false);
  const [disclosureSeen, setDisclosureSeen] = useState<boolean>(() =>
    recognitionFactory ? false : readDisclosureAcknowledged(),
  );

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  const announceRef = useRef(onStatusAnnouncement);
  announceRef.current = onStatusAnnouncement;

  const controllerRef = useRef<AskVoiceController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new AskVoiceController({
      getDraft: () => draftRef.current,
      setDraft: (value) => onDraftChangeRef.current(value),
      maxLength,
      onInterim: (text) => setInterimText(text),
      onStatus: (nextStatus, error) => {
        setStatus(nextStatus);
        setErrorKind(error);
        if (nextStatus !== 'listening') setElapsedSeconds(0);
        const message = formatAnnouncement(nextStatus, error);
        if (message) announceRef.current?.(message);
      },
    });
  }

  const createAdapter = useCallback((): VoiceRecognitionAdapter | null => {
    if (recognitionFactory) return recognitionFactory();
    const win =
      typeof window === 'undefined'
        ? undefined
        : (window as unknown as Parameters<typeof getBrowserRecognitionCtor>[0]);
    const ctor = getBrowserRecognitionCtor(win);
    return ctor ? new ctor() : null;
  }, [recognitionFactory]);

  const begin = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller || controller.isActive) return; // one session, repeated taps ignored
    if (!support.supported) {
      setStatus('error');
      setErrorKind('unsupported');
      announceRef.current?.(voiceErrorMessage('unsupported'));
      return;
    }
    const adapter = createAdapter();
    if (!adapter) {
      setStatus('error');
      setErrorKind('unsupported');
      announceRef.current?.(voiceErrorMessage('unsupported'));
      return;
    }
    setErrorKind(null);
    setInterimText('');
    setElapsedSeconds(0);
    controller.start(adapter);
  }, [createAdapter, support.supported]);

  const startListening = useCallback(() => {
    if (!support.supported) {
      begin(); // surfaces the visible unsupported error immediately
      return;
    }
    if (!disclosureSeen) {
      setNeedsDisclosure(true);
      return;
    }
    begin();
  }, [begin, disclosureSeen, support.supported]);

  const acknowledgeAndStart = useCallback(() => {
    writeDisclosureAcknowledged();
    setDisclosureSeen(true);
    setNeedsDisclosure(false);
    begin();
  }, [begin]);

  const dismissDisclosure = useCallback(() => setNeedsDisclosure(false), []);

  const stopListening = useCallback(() => controllerRef.current?.stop(), []);
  const cancelListening = useCallback(() => controllerRef.current?.cancel(), []);

  // Elapsed timer only while a session is live; interim text is not announced.
  useEffect(() => {
    if (status !== 'listening' && status !== 'stopping') return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [status]);

  // Match/cycle/account switch: abort recognition, restore the prior draft.
  const firstKeyRef = useRef(sessionKey);
  useEffect(() => {
    if (firstKeyRef.current === sessionKey) return;
    firstKeyRef.current = sessionKey;
    controllerRef.current?.cancel();
    setNeedsDisclosure(false);
  }, [sessionKey]);

  // Backgrounding stops (finalizes) rather than sending anything.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') controllerRef.current?.stop();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Network loss mid-dictation: finalize what was recognised, keep it editable.
  useEffect(() => {
    const onOffline = () => controllerRef.current?.stop();
    window.addEventListener('offline', onOffline);
    return () => window.removeEventListener('offline', onOffline);
  }, []);

  // Unmount (navigation away): abort and release native resources.
  useEffect(() => {
    return () => {
      controllerRef.current?.cancel();
    };
  }, []);

  return {
    supported: support.supported,
    unsupportedReason: support.reason,
    status,
    isListening: status === 'listening' || status === 'stopping',
    interimText,
    errorMessage: status === 'error' && errorKind ? voiceErrorMessage(errorKind) : null,
    elapsedSeconds,
    needsDisclosure: needsDisclosure && !disclosureSeen,
    startListening,
    acknowledgeAndStart,
    dismissDisclosure,
    stopListening,
    cancelListening,
  };
}

export type UseAskVoiceInputResultType = UseAskVoiceInputResult;
