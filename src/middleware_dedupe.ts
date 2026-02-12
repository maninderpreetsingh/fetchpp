import type { FetchPPMiddleware } from "./types";

const DEFAULT_METHODS = new Set(["GET", "HEAD"]);

export type DedupeKeyFn = (url: string, init: RequestInit) => string;

const DEFAULT_IGNORE_HEADERS = new Set([
  "x-request-id",
  "traceparent",
  "tracestate",
]);

function stableHeadersKey(h?: HeadersInit, ignore = DEFAULT_IGNORE_HEADERS): string {
  if (!h) return "";
  const headers = new Headers(h);
  const entries: Array<[string, string]> = [];

  headers.forEach((v, k) => {
    const key = k.toLowerCase();
    if (ignore.has(key)) return;
    entries.push([key, v]);
  });

  entries.sort((a, b) => a[0].localeCompare(b[0]));
  return entries.map(([k, v]) => `${k}:${v}`).join("|");
}

export function defaultDedupeKey(url: string, init: RequestInit): string {
  const method = (init.method ?? "GET").toUpperCase();
  // Key ignores volatile headers by default
  return `${method} ${url} h=${stableHeadersKey(init.headers)}`;
}

type BufferedResponse = {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: ArrayBuffer;
};

function headersToPairs(headers: Headers): [string, string][] {
  const out: [string, string][] = [];
  headers.forEach((v, k) => out.push([k, v]));
  return out;
}

function bufferedToResponse(b: BufferedResponse): Response {
  const body = b.body.slice(0);
  return new Response(body, { status: b.status, statusText: b.statusText, headers: new Headers(b.headers) });
}

async function bufferResponse(res: Response): Promise<BufferedResponse> {
  const body = await res.arrayBuffer();
  return {
    status: res.status,
    statusText: res.statusText,
    headers: headersToPairs(res.headers),
    body,
  };
}

export function withInFlightDedupe(opts?: {
  key?: DedupeKeyFn;
  methods?: string[];
}): FetchPPMiddleware {
  const keyFn = opts?.key ?? defaultDedupeKey;
  const methods = new Set((opts?.methods ?? Array.from(DEFAULT_METHODS)).map((m) => m.toUpperCase()));

  const inflight = new Map<string, Promise<BufferedResponse>>();

  return (next) => async (url, init, ctx) => {
    const method = (init.method ?? "GET").toUpperCase();
    const dedupeEnabled = (init as any).dedupe !== false;

    if (!dedupeEnabled || !methods.has(method)) {
      return next(url, init, ctx);
    }

    const key = keyFn(url, init);
    const existing = inflight.get(key);
    if (existing) {
      ctx.emit?.({ type: "dedupe_hit", requestId: ctx.requestId, url, method, attempt: ctx.attempt, key } as any);
      const buffered = await existing;
      return bufferedToResponse(buffered);
    }

    const p = (async () => {
      const res = await next(url, init, ctx);
      return await bufferResponse(res);
    })();

    inflight.set(key, p);

    try {
      const buffered = await p;
      return bufferedToResponse(buffered);
    } finally {
      inflight.delete(key);
    }
  };
}