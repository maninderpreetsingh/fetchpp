import { createLimiter } from "./concurrency";
import type {
  CreateClientOptions,
  FetchPPClient,
  FetchPPContext,
  FetchPPHandler,
  FetchPPMiddleware,
  FetchPPOptions,
} from "./types";
import {
  withBaseUrl,
  withHeaders,
  withJsonBody,
  withRequestId,
  withRetry,
  withTimeoutMs,
  withThrowHttpErrors,
} from "./middleware";
import { withTiming, withTraceHeaders } from "./middleware_observability";
import type { FetchPPEventHandler } from "./telemetry";
import { withInFlightDedupe } from "./middleware_dedupe";
import { withCircuitBreaker } from "./middleware_circuit_breaker";
import { withCache } from "./middleware_cache";
import { toHTTPError } from "./response_utils";
import { safeJsonFromResponse, type SafeResult } from "./safe";


function randomId(): string {
  const c = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

function compose(handler: FetchPPHandler, middleware: FetchPPMiddleware[]): FetchPPHandler {
  return middleware.reduceRight((next, mw) => mw(next), handler);
}

function getHost(url: string): string {
  try {
    return new URL(url).host || "__nohost__";
  } catch {
    return "__badurl__";
  }
}

export function createClient(opts?: CreateClientOptions): FetchPPClient {
  const globalLimit = createLimiter(opts?.concurrency ?? 0);

  const perHostMax = opts?.concurrencyPerHost ?? 0;
  const hostLimiters = new Map<string, ReturnType<typeof createLimiter>>();
  const hostLimit = (host: string) => {
    if (!perHostMax || perHostMax <= 0) return (fn: any) => fn();
    let lim = hostLimiters.get(host);
    if (!lim) {
      lim = createLimiter(perHostMax);
      hostLimiters.set(host, lim);
    }
    return lim;
  };

  const baseHandler: FetchPPHandler = async (url, init) => fetch(url, init);

  const builtins: FetchPPMiddleware[] = [];
  if (opts?.baseUrl) builtins.push(withBaseUrl(opts.baseUrl));
  if (opts?.headers) builtins.push(withHeaders(opts.headers));

  builtins.push(withTraceHeaders());
  builtins.push(withTiming());

  builtins.push(withCircuitBreaker());
  builtins.push(withInFlightDedupe());

  // short-lived cache after completion + etag revalidation
  builtins.push(withCache({ ttlMs: 2000 }));

  builtins.push(withRequestId());
  builtins.push(withJsonBody());

  if (opts?.retry) builtins.push(withRetry(opts.retry));

  const chain = compose(baseHandler, [...builtins, ...(opts?.middleware ?? [])]);

  const doFetch = async (
    input: string,
    options?: (FetchPPOptions & { onEvent?: FetchPPEventHandler })
  ): Promise<Response> => {
    const requestId = options?.requestId ?? randomId();

    const ctx: FetchPPContext = {
      attempt: 1,
      requestId,
      startTimeMs: Date.now(),
      emit: ((e) => {
        options?.onEvent?.(e);
        opts?.onEvent?.(e);
      }) as FetchPPEventHandler,
    };

    const perReq: FetchPPMiddleware[] = [];
    if (options?.timeoutMs != null) perReq.push(withTimeoutMs(options.timeoutMs));
    if (options?.retry) perReq.push(withRetry(options.retry));
    if (options?.throwHttpErrors) perReq.push(withThrowHttpErrors());

    const finalHandler = perReq.length ? compose(chain, perReq) : chain;

    const init: RequestInit = { ...options };
    delete (init as any).timeoutMs;
    delete (init as any).retry;
    delete (init as any).throwHttpErrors;
    delete (init as any).requestId;
    delete (init as any).onEvent;

    // keep: dedupe, circuitBreaker, cache, cacheMode for middleware

    const resolvedUrl = opts?.baseUrl ? new URL(input, opts.baseUrl).toString() : input;
    const host = getHost(resolvedUrl);
    const hostLimiter = hostLimit(host);

    return globalLimit(() => hostLimiter(() => finalHandler(input, init, ctx)));
  };

  return {
    fetch: doFetch,

    ok: async (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => {
      const res = await doFetch(input, { ...options, throwHttpErrors: true });
      return res;
    },

    expectJson: async <T = any>(input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => {
      const res = await doFetch(input, options);
      if (!res.ok) {
        const method = (options?.method ?? "GET").toUpperCase();
        throw await toHTTPError(res, { requestId: options?.requestId, url: input, method });
      }
      return (await res.json()) as T;
    },

    safeJson: async <T = any>(input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => {
      const res = await doFetch(input, options);
      return (await safeJsonFromResponse<T>(res)) as SafeResult<T>;
    },

    json: async <T = any>(input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => {
      const res = await doFetch(input, options);
      return (await res.json()) as T;
    },

    text: async (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => {
      const res = await doFetch(input, options);
      return await res.text();
    },

    arrayBuffer: async (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => {
      const res = await doFetch(input, options);
      return await res.arrayBuffer();
    },

    map: async <T, R>(items: T[], fn: (item: T, idx: number) => Promise<R>, mapOpts?: { concurrency?: number }) => {
      const localLimit = createLimiter(mapOpts?.concurrency ?? 0);
      return Promise.all(items.map((it, i) => localLimit(() => fn(it, i))));
    },
  };
}

export const fetchpp = (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) =>
  createClient().fetch(input, options);