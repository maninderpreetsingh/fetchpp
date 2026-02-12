export function anySignal(signals: AbortSignal[]): AbortSignal {
  // Modern runtimes
  const anyFn = (AbortSignal as any).any as ((sigs: AbortSignal[]) => AbortSignal) | undefined;
  if (anyFn) return anyFn(signals);

  // Fallback polyfill
  const ctrl = new AbortController();

  const onAbort = () => {
    try {
      ctrl.abort();
    } catch {
      // ignore
    }
  };

  for (const s of signals) {
    if (s.aborted) return s;
    s.addEventListener("abort", onAbort, { once: true });
  }
  return ctrl.signal;
}

export function withTimeout(
  baseSignal: AbortSignal | undefined,
  timeoutMs: number | undefined
): { signal: AbortSignal | undefined; cancel: () => void } {
  if (!timeoutMs || timeoutMs <= 0) return { signal: baseSignal, cancel: () => {} };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  const signal = baseSignal ? anySignal([baseSignal, ctrl.signal]) : ctrl.signal;

  return {
    signal,
    cancel: () => clearTimeout(timer),
  };
}