import type { FetchPPMiddleware } from "./types";
import { generateTraceparent } from "./trace";
import { nowMs } from "./telemetry";

export function withTraceHeaders(opts?: {
  traceparentHeader?: string; // default "traceparent"
  requestIdHeader?: string;   // default "x-request-id" (usually already added by withRequestId)
  ensureTraceparent?: boolean; // default true
}) : FetchPPMiddleware {
  const traceHeader = (opts?.traceparentHeader ?? "traceparent").toLowerCase();
  const ensureTrace = opts?.ensureTraceparent ?? true;

  return (next) => async (url, init, ctx) => {
    const h = new Headers(init.headers);

    if (ensureTrace && !h.has(traceHeader)) {
      h.set(traceHeader, generateTraceparent());
    }

    // request id is handled by withRequestId(), but keep safe:
    const ridHeader = (opts?.requestIdHeader ?? "x-request-id").toLowerCase();
    if (!h.has(ridHeader)) h.set(ridHeader, ctx.requestId);

    return next(url, { ...init, headers: h }, ctx);
  };
}

export function withTiming(): FetchPPMiddleware {
  return (next) => async (url, init, ctx) => {
    const method = (init.method ?? "GET").toUpperCase();
    const start = nowMs();

    ctx.emit?.({
      type: "request_start",
      requestId: ctx.requestId,
      url,
      method,
      attempt: ctx.attempt,
      startTimeMs: start,
    });

    try {
      const res = await next(url, init, ctx);
      const end = nowMs();

      ctx.emit?.({
        type: "request_end",
        requestId: ctx.requestId,
        url,
        method,
        attempt: ctx.attempt,
        startTimeMs: start,
        endTimeMs: end,
        durationMs: end - start,
        status: res.status,
        ok: res.ok,
      });

      return res;
    } catch (error) {
      const end = nowMs();

      ctx.emit?.({
        type: "request_error",
        requestId: ctx.requestId,
        url,
        method,
        attempt: ctx.attempt,
        startTimeMs: start,
        endTimeMs: end,
        durationMs: end - start,
        error,
      });

      throw error;
    }
  };
}