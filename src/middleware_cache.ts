import type { FetchPPMiddleware } from "./types";
import { defaultDedupeKey, type DedupeKeyFn } from "./middleware_dedupe";

const DEFAULT_METHODS = new Set(["GET", "HEAD"]);

type CachedResponse = {
  expiresAtMs: number;
  staleUntilMs: number; // keep stale entry until this time for revalidation
  status: number;
  statusText: string;
  headers: [string, string][];
  body: ArrayBuffer;
  etag?: string;
};

function headersToPairs(headers: Headers): [string, string][] {
  const out: [string, string][] = [];
  headers.forEach((v, k) => out.push([k, v]));
  return out;
}

function pairsToHeaders(pairs: [string, string][]): Headers {
  return new Headers(pairs);
}

async function responseToCacheEntry(res: Response, ttlMs: number, staleMs: number): Promise<CachedResponse> {
  const body = await res.arrayBuffer();
  const h = new Headers(res.headers);
  const etag = h.get("etag") ?? undefined;

  const now = Date.now();
  return {
    expiresAtMs: now + ttlMs,
    staleUntilMs: now + ttlMs + staleMs,
    status: res.status,
    statusText: res.statusText,
    headers: headersToPairs(h),
    body,
    etag,
  };
}

function cacheEntryToResponse(entry: CachedResponse): Response {
  const headers = pairsToHeaders(entry.headers);
  const body = entry.body.slice(0);
  return new Response(body, { status: entry.status, statusText: entry.statusText, headers });
}

export function withCache(opts?: {
  ttlMs?: number; // default 2000
  staleMs?: number; // default 60000 (keep stale entries for ETag revalidation)
  key?: DedupeKeyFn; // default defaultDedupeKey
  methods?: string[]; // default GET/HEAD
  revalidateWithEtag?: boolean; // default true
}): FetchPPMiddleware {
  const ttlMs = opts?.ttlMs ?? 2000;
  const staleMs = opts?.staleMs ?? 60_000;
  const keyFn = opts?.key ?? defaultDedupeKey;
  const methods = new Set((opts?.methods ?? Array.from(DEFAULT_METHODS)).map((m) => m.toUpperCase()));
  const revalidate = opts?.revalidateWithEtag ?? true;

  const cache = new Map<string, CachedResponse>();

  function cleanup() {
    const now = Date.now();
    for (const [k, v] of cache.entries()) {
      // Only delete once stale window ends
      if (v.staleUntilMs <= now) cache.delete(k);
    }
  }

  return (next) => async (url, init, ctx) => {
    const method = (init.method ?? "GET").toUpperCase();
    const enabled = (init as any).cache !== false;
    const mode = ((init as any).cacheMode ?? "default") as "default" | "no-store" | "reload";

    if (!enabled || mode === "no-store" || !methods.has(method)) {
      return next(url, init, ctx);
    }

    cleanup();

    const key = keyFn(url, init);
    const existing = cache.get(key);
    const now = Date.now();

    const isFresh = !!existing && existing.expiresAtMs > now;

    if (existing && isFresh && mode !== "reload") {
      ctx.emit?.({ type: "cache_hit", requestId: ctx.requestId, url, method, key } as any);
      return cacheEntryToResponse(existing);
    }

    // Revalidate using stale entry (even if expired), as long as within stale window
    let init2 = init;
    if (existing?.etag && revalidate && existing.staleUntilMs > now) {
      const h = new Headers(init.headers);
      if (!h.has("if-none-match")) {
        h.set("if-none-match", existing.etag);
        init2 = { ...init, headers: h };
        ctx.emit?.({ type: "cache_revalidate", requestId: ctx.requestId, url, method, key, etag: existing.etag } as any);
      }
    }

    const res = await next(url, init2, ctx);

    if (res.status === 304 && existing) {
      ctx.emit?.({ type: "cache_304", requestId: ctx.requestId, url, method, key, etag: existing.etag } as any);

      // Refresh expiry; keep the same body/headers
      existing.expiresAtMs = Date.now() + ttlMs;
      existing.staleUntilMs = existing.expiresAtMs + staleMs;
      cache.set(key, existing);

      return cacheEntryToResponse(existing);
    }

    if (res.ok) {
      const entry = await responseToCacheEntry(res, ttlMs, staleMs);
      cache.set(key, entry);
      return cacheEntryToResponse(entry);
    }

    return res;
  };
}