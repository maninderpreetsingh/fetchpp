import { CircuitOpenError } from "./errors";
import type { FetchPPMiddleware } from "./types";

type State = "closed" | "open" | "half_open";

type Breaker = {
  state: State;
  openedAtMs: number;
  openUntilMs: number;

  // rolling window counters
  windowStartMs: number;
  total: number;
  failures: number;

  // half-open gating
  halfOpenInFlight: number;
};

export type CircuitBreakerOptions = {
  // rolling window for failure rate
  windowMs?: number;          // default 10_000
  minRequests?: number;       // default 20
  failureRate?: number;       // default 0.5 (50%)

  // open duration
  openMs?: number;            // default 10_000

  // half-open max concurrent probes
  halfOpenMax?: number;       // default 1

  // what counts as failure
  failureStatuses?: number[]; // default: 500-599 + 429 + 408
  key?: (url: string, init: RequestInit) => string; // default host
};

const DEFAULT_FAILURE_STATUSES = new Set<number>([
  408, 429, 500, 501, 502, 503, 504,
]);

function defaultKey(url: string): string {
  try {
    return new URL(url).host || "__nohost__";
  } catch {
    return "__badurl__";
  }
}

function isFailureStatus(status: number, set: Set<number>): boolean {
  if (set.has(status)) return true;
  if (status >= 500 && status <= 599) return true;
  return false;
}

export function withCircuitBreaker(opts?: CircuitBreakerOptions): FetchPPMiddleware {
  const windowMs = opts?.windowMs ?? 10_000;
  const minRequests = opts?.minRequests ?? 20;
  const failureRate = opts?.failureRate ?? 0.5;
  const openMs = opts?.openMs ?? 10_000;
  const halfOpenMax = opts?.halfOpenMax ?? 1;

  const failureSet = new Set<number>(opts?.failureStatuses ?? Array.from(DEFAULT_FAILURE_STATUSES));
  const keyFn = opts?.key ?? ((url: string) => defaultKey(url));

  const breakers = new Map<string, Breaker>();

  function getBreaker(key: string): Breaker {
    const now = Date.now();
    let b = breakers.get(key);
    if (!b) {
      b = {
        state: "closed",
        openedAtMs: 0,
        openUntilMs: 0,
        windowStartMs: now,
        total: 0,
        failures: 0,
        halfOpenInFlight: 0,
      };
      breakers.set(key, b);
    }
    // reset rolling window if expired
    if (now - b.windowStartMs > windowMs) {
      b.windowStartMs = now;
      b.total = 0;
      b.failures = 0;
    }
    return b;
  }

  function toOpen(key: string, b: Breaker) {
    const now = Date.now();
    b.state = "open";
    b.openedAtMs = now;
    b.openUntilMs = now + openMs;
  }

  function toHalfOpen(b: Breaker) {
    b.state = "half_open";
    b.halfOpenInFlight = 0;
  }

  function toClosed(b: Breaker) {
    const now = Date.now();
    b.state = "closed";
    b.windowStartMs = now;
    b.total = 0;
    b.failures = 0;
    b.halfOpenInFlight = 0;
    b.openedAtMs = 0;
    b.openUntilMs = 0;
  }

  return (next) => async (url, init, ctx) => {
    const enabled = (init as any).circuitBreaker !== false;
    if (!enabled) return next(url, init, ctx);

    const method = (init.method ?? "GET").toUpperCase();
    const key = keyFn(url, init);
    const b = getBreaker(key);
    const now = Date.now();

    if (b.state === "open") {
      if (now >= b.openUntilMs) {
        toHalfOpen(b);
        ctx.emit?.({ type: "circuit_state", key, state: "half_open" } as any);
      } else {
        ctx.emit?.({
          type: "circuit_open",
          requestId: ctx.requestId,
          url,
          method,
          attempt: ctx.attempt,
          key,
          openUntilMs: b.openUntilMs,
        } as any);
        throw new CircuitOpenError(`Circuit open for ${key} until ${new Date(b.openUntilMs).toISOString()}`);
      }
    }

    if (b.state === "half_open") {
      if (b.halfOpenInFlight >= halfOpenMax) {
        // Fail fast; keep half-open
        throw new CircuitOpenError(`Circuit half-open (probe limit) for ${key}`);
      }
      b.halfOpenInFlight++;
    }

    try {
      const res = await next(url, init, ctx);

      // record
      const failed = isFailureStatus(res.status, failureSet);
      b.total++;
      if (failed) b.failures++;

      if (b.state === "half_open") {
        b.halfOpenInFlight = Math.max(0, b.halfOpenInFlight - 1);
        if (failed) {
          toOpen(key, b);
          ctx.emit?.({ type: "circuit_state", key, state: "open" } as any);
        } else {
          toClosed(b);
          ctx.emit?.({ type: "circuit_state", key, state: "closed" } as any);
        }
        return res;
      }

      // closed: decide open
      if (b.total >= minRequests) {
        const rate = b.failures / b.total;
        if (rate >= failureRate) {
          toOpen(key, b);
          ctx.emit?.({ type: "circuit_state", key, state: "open" } as any);
        }
      }

      return res;
    } catch (e) {
      // treat thrown errors as failures
      b.total++;
      b.failures++;

      if (b.state === "half_open") {
        b.halfOpenInFlight = Math.max(0, b.halfOpenInFlight - 1);
        toOpen(key, b);
        ctx.emit?.({ type: "circuit_state", key, state: "open" } as any);
      } else if (b.total >= minRequests) {
        const rate = b.failures / b.total;
        if (rate >= failureRate) {
          toOpen(key, b);
          ctx.emit?.({ type: "circuit_state", key, state: "open" } as any);
        }
      }

      throw e;
    }
  };
}