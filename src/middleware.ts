import { HTTPError, TimeoutError } from "./errors";
import { withTimeout } from "./abort";
import { computeDelayMs, DEFAULT_RETRY, shouldRetry } from "./retry";
import type { FetchPPMiddleware, RetryOptions } from "./types";
import { toHTTPError } from "./response_utils";

export function withBaseUrl(baseUrl: string): FetchPPMiddleware {
  return (next) => async (url, init, ctx) => {
    const full = new URL(url, baseUrl).toString();
    return next(full, init, ctx);
  };
}

export function withHeaders(headers: Record<string, string>): FetchPPMiddleware {
  return (next) => async (url, init, ctx) => {
    const merged = new Headers(init.headers);
    for (const [k, v] of Object.entries(headers)) merged.set(k, v);
    return next(url, { ...init, headers: merged }, ctx);
  };
}

export function withRequestId(headerName = "x-request-id"): FetchPPMiddleware {
  return (next) => async (url, init, ctx) => {
    const h = new Headers(init.headers);
    if (!h.has(headerName)) h.set(headerName, ctx.requestId);
    return next(url, { ...init, headers: h }, ctx);
  };
}

export function withTimeoutMs(defaultTimeoutMs: number): FetchPPMiddleware {
  return (next) => async (url, init, ctx) => {
    const { signal, cancel } = withTimeout(init.signal as AbortSignal, defaultTimeoutMs);
    try {
      return await next(url, { ...init, signal }, ctx);
    } catch (e) {
      // If aborted due to timeout, surface as TimeoutError where possible
      if (signal?.aborted) throw new TimeoutError(`Timeout after ${defaultTimeoutMs}ms`, e);
      throw e;
    } finally {
      cancel();
    }
  };
}

export function withThrowHttpErrors(): FetchPPMiddleware {
  return (next) => async (url, init, ctx) => {
    const res = await next(url, init, ctx);
    if (!res.ok) {
      const method = (init.method ?? "GET").toUpperCase();
      throw await toHTTPError(res, { requestId: ctx.requestId, url, method });
    }
    return res;
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function withJsonBody(): FetchPPMiddleware {
  return (next) => async (url, init, ctx) => {
    const h = new Headers(init.headers);

    const body = (init as any).body;
    if (isPlainObject(body)) {
      if (!h.has("content-type")) h.set("content-type", "application/json");
      return next(url, { ...init, headers: h, body: JSON.stringify(body) }, ctx);
    }

    return next(url, { ...init, headers: h }, ctx);
  };
}

export function withRetry(retryOverrides?: RetryOptions): FetchPPMiddleware {
  const retryCfg = { ...DEFAULT_RETRY, ...(retryOverrides ?? {}) };

  return (next) => async (url, init, ctx) => {
    const method = (init.method ?? "GET").toUpperCase();
    const started = Date.now();

    while (true) {
      const now = Date.now();
      if (retryCfg.maxTotalTimeMs != null && now - started > retryCfg.maxTotalTimeMs) {
        throw new TimeoutError(`Retry budget exceeded (${retryCfg.maxTotalTimeMs}ms)`);
      }

      try {
        const res = await next(url, init, ctx);

        if (!res.ok && shouldRetry({ method, status: res.status, attempt: ctx.attempt, retry: retryCfg })) {
          const delay = await computeDelayMs(res, retryCfg, ctx.attempt);
          await new Promise((r) => setTimeout(r, delay));
          ctx.attempt++;
          continue;
        }

        return res;
      } catch (e) {
        if (shouldRetry({ method, status: undefined, attempt: ctx.attempt, retry: retryCfg })) {
          const delay = await computeDelayMs(undefined, retryCfg, ctx.attempt);
          await new Promise((r) => setTimeout(r, delay));
          ctx.attempt++;
          continue;
        }
        throw e;
      }
    }
  };
}