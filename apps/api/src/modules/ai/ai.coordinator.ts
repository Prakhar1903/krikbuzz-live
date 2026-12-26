import type {
  AiTextProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
} from './ai.types.js';

export type AiWorkload = 'moderation' | 'ask' | 'commentary' | 'innings_summary';

export interface AiCoordinatorOptions {
  readonly maxTotalConcurrent?: number;
  readonly maxBackgroundConcurrent?: number;
  readonly maxInteractiveQueue?: number;
  readonly maxInteractiveWaitMs?: number;
  readonly failureThreshold?: number;
  readonly defaultCooldownMs?: number;
  readonly maxCooldownMs?: number;
  readonly reserveRequest?: (workload: AiWorkload) => Promise<boolean>;
  readonly now?: () => number;
}

export interface AiCoordinatorMetrics {
  readonly activeTotal: number;
  readonly activeBackground: number;
  readonly peakTotal: number;
  readonly peakBackground: number;
  readonly queueDepth: number;
  readonly peakQueueDepth: number;
  readonly cooldownActive: boolean;
  readonly totalRequests: number;
  readonly requestsByWorkload: Readonly<Record<AiWorkload, number>>;
}

export interface AiCoordinator {
  readonly wrapProvider: (provider: AiTextProvider, workload: AiWorkload) => AiTextProvider;
  readonly getMetrics: () => AiCoordinatorMetrics;
}

interface QueuedWaiter {
  readonly resolve: (admitted: boolean) => void;
  readonly timer: NodeJS.Timeout;
  settled: boolean;
}

function isInteractiveWorkload(w: AiWorkload): boolean {
  return w === 'moderation' || w === 'ask';
}

export function createAiCoordinator(options: AiCoordinatorOptions = {}): AiCoordinator {
  const maxTotal = Math.max(2, options.maxTotalConcurrent ?? 6);
  const maxBackground = Math.max(1, Math.min(maxTotal - 1, options.maxBackgroundConcurrent ?? 3));
  const maxQueue = Math.max(1, options.maxInteractiveQueue ?? 12);
  const maxWaitMs = Math.max(100, options.maxInteractiveWaitMs ?? 2000);
  const failureThreshold = Math.max(1, options.failureThreshold ?? 3);
  const defaultCooldownMs = Math.max(500, options.defaultCooldownMs ?? 15_000);
  const maxCooldownMs = Math.max(defaultCooldownMs, options.maxCooldownMs ?? 60_000);
  const now = options.now ?? (() => Date.now());

  let activeTotal = 0;
  let activeBackground = 0;
  let peakTotal = 0;
  let peakBackground = 0;
  let peakQueueDepth = 0;
  let totalRequests = 0;

  type Circuit = {
    failures: number;
    until: number;
    reason: 'rate_limited' | 'provider_error' | 'auth_error';
    probing: boolean;
  };
  // Only server-configured model IDs reach the provider.
  const circuits = new Map<string, Circuit>();

  const requestsByWorkload: Record<AiWorkload, number> = {
    moderation: 0,
    ask: 0,
    commentary: 0,
    innings_summary: 0,
  };

  const interactiveQueue: QueuedWaiter[] = [];

  function updatePeaks(): void {
    if (activeTotal > peakTotal) peakTotal = activeTotal;
    if (activeBackground > peakBackground) peakBackground = activeBackground;
    if (interactiveQueue.length > peakQueueDepth) peakQueueDepth = interactiveQueue.length;
  }

  function wakeNextWaiter(): void {
    while (interactiveQueue.length > 0 && activeTotal < maxTotal) {
      const waiter = interactiveQueue.shift()!;
      if (waiter.settled) continue;
      waiter.settled = true;
      clearTimeout(waiter.timer);
      activeTotal += 1;
      updatePeaks();
      waiter.resolve(true);
      return;
    }
  }

  function waitForInteractiveSlot(waitBudgetMs: number): Promise<boolean> {
    if (activeTotal < maxTotal) {
      activeTotal += 1;
      updatePeaks();
      return Promise.resolve(true);
    }
    if (interactiveQueue.length >= maxQueue || waitBudgetMs <= 50) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      const waiter: QueuedWaiter = {
        resolve,
        settled: false,
        timer: setTimeout(() => {
          if (waiter.settled) return;
          waiter.settled = true;
          const idx = interactiveQueue.indexOf(waiter);
          if (idx >= 0) interactiveQueue.splice(idx, 1);
          resolve(false);
        }, waitBudgetMs),
      };
      waiter.timer.unref?.();
      interactiveQueue.push(waiter);
      updatePeaks();
    });
  }

  function recordOutcome(
    circuit: Circuit,
    res: StructuredGenerationResult,
    isProbe: boolean,
  ): void {
    // Earlier requests may still finish after another request opened the circuit.
    if (circuit.until && !isProbe && (res.ok || res.reason !== 'rate_limited')) return;
    if (res.ok) {
      circuit.failures = 0;
      circuit.until = 0;
      return;
    }
    if (res.reason === 'rate_limited' || res.reason === 'auth_error') {
      circuit.reason = res.reason;
      const delay =
        res.reason === 'auth_error' ? maxCooldownMs : res.retryAfterMs || defaultCooldownMs;
      circuit.until = Math.max(circuit.until, now() + delay);
      return;
    }
    if (['timeout', 'provider_error', 'network_error'].includes(res.reason) || isProbe) {
      circuit.failures += 1;
      if (circuit.failures >= failureThreshold || isProbe) {
        circuit.reason = 'provider_error';
        const delay = defaultCooldownMs * 2 ** Math.max(0, circuit.failures - failureThreshold);
        circuit.until = now() + Math.min(maxCooldownMs, delay);
      }
    }
  }

  function wrapProvider(provider: AiTextProvider, workload: AiWorkload): AiTextProvider {
    const interactive = isInteractiveWorkload(workload);

    return {
      name: provider.name,
      async generateStructuredJson(
        request: StructuredGenerationRequest,
      ): Promise<StructuredGenerationResult> {
        const startedAt = now();
        const circuit = circuits.get(request.model) ?? {
          failures: 0,
          until: 0,
          reason: 'provider_error',
          probing: false,
        };
        circuits.set(request.model, circuit);
        const blocked = (): StructuredGenerationResult => ({
          ok: false,
          reason: circuit.reason,
          diagnosticCategory: 'circuit_open',
          retryAfterMs: Math.max(100, circuit.until - now()),
          durationMs: Math.max(0, now() - startedAt),
        });
        if (circuit.until > startedAt || circuit.probing) return blocked();
        // Reserve the one recovery probe before yielding to queue admission.
        const isProbe = circuit.until > 0;
        if (isProbe) circuit.probing = true;

        // 2. Admission control with reserved interactive capacity
        if (interactive) {
          const waitBudget = Math.min(maxWaitMs, Math.max(0, request.timeoutMs - 200));
          const admitted = await waitForInteractiveSlot(waitBudget);
          if (!admitted) {
            if (isProbe) circuit.probing = false;
            return {
              ok: false,
              reason: 'provider_error',
              diagnosticCategory: 'queue_saturated',
              durationMs: Math.max(0, now() - startedAt),
            };
          }
        } else {
          if (activeTotal >= maxTotal || activeBackground >= maxBackground) {
            if (isProbe) circuit.probing = false;
            return {
              ok: false,
              reason: 'rate_limited',
              diagnosticCategory: 'concurrency_saturated',
              retryAfterMs: 1500,
              durationMs: 0,
            };
          }
          activeTotal += 1;
          activeBackground += 1;
          updatePeaks();
        }

        try {
          const waitedMs = Math.max(0, now() - startedAt);
          const remainingTimeout = request.timeoutMs - waitedMs;
          if (remainingTimeout <= 50) {
            return {
              ok: false,
              reason: 'timeout',
              diagnosticCategory: 'timeout',
              durationMs: waitedMs,
            };
          }

          // Recheck after waiting. A queued request must respect a new cooldown.
          if (circuit.until > now() || (!isProbe && circuit.until > 0)) return blocked();
          if (options.reserveRequest && !await options.reserveRequest(workload)) {
            return {
              ok: false,
              reason: 'rate_limited',
              diagnosticCategory: 'budget_exhausted',
              retryAfterMs: 60_000,
              durationMs: now() - startedAt,
            };
          }
          // A database reservation can consume the remaining retry window.
          // Keep the reservation conservative if the deadline has passed.
          const elapsedMs = Math.max(0, now() - startedAt);
          const providerMs = request.timeoutMs - elapsedMs;
          if (providerMs <= 50) {
            return {
              ok: false,
              reason: 'timeout',
              diagnosticCategory: 'timeout',
              durationMs: elapsedMs,
            };
          }
          if (circuit.until > now() || (!isProbe && circuit.until > 0)) return blocked();
          totalRequests += 1;
          requestsByWorkload[workload] += 1;
          const adjustedRequest: StructuredGenerationRequest =
            elapsedMs > 0 ? { ...request, timeoutMs: providerMs } : request;

          const res = await provider.generateStructuredJson(adjustedRequest);
          // A separate in-flight request can extend Retry-After during the probe.
          if (!isProbe || circuit.until <= now()) recordOutcome(circuit, res, isProbe);
          return res;
        } catch {
          const failure: StructuredGenerationResult = {
            ok: false,
            reason: 'network_error',
            diagnosticCategory: 'network_error',
            durationMs: Math.max(0, now() - startedAt),
          };
          recordOutcome(circuit, failure, isProbe);
          return failure;
        } finally {
          if (isProbe) circuit.probing = false;
          activeTotal = Math.max(0, activeTotal - 1);
          if (!interactive) {
            activeBackground = Math.max(0, activeBackground - 1);
          }
          wakeNextWaiter();
        }
      },
    };
  }

  function getMetrics(): AiCoordinatorMetrics {
    return {
      activeTotal,
      activeBackground,
      peakTotal,
      peakBackground,
      queueDepth: interactiveQueue.length,
      peakQueueDepth,
      cooldownActive: [...circuits.values()].some((c) => c.until > now() || c.probing),
      totalRequests,
      requestsByWorkload: { ...requestsByWorkload },
    };
  }

  return { wrapProvider, getMetrics };
}
