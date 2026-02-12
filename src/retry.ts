import type { RetryOptions } from "./types";

export const DEFAULT_RETRY: Required<Omit<RetryOptions, "maxTotalTimeMs">> & {
  maxTotalTimeMs?: number;
} = {
  retries: 0,
  minDelayMs: 200,
  maxDelayMs: 5_000,
  factor: 2,
  jitter: true,
  retryOnStatuses: [408, 409, 425, 429, 500, 502, 503, 504],
  retryOnMethods: ["GET", "HEAD", "OPTIONS"],
  respectRetryAfter: true,
  maxTotalTimeMs: undefined,
};

export function shouldRetry(args: {
  method: string;
  status?: number;
  attempt: number;
  retry: typeof DEFAULT_RETRY;
}) {
  const { method, status, attempt, retry } = args;

  // attempt=1 is the first try; retries means additional attempts.
  if (attempt > retry.retries + 1) return false;

  if (!retry.retryOnMethods.includes(method)) return false;

  if (status == null) {
    // network-ish errors (TypeError in browser, etc.)
    return true;
  }
  return retry.retryOnStatuses.includes(status);
}

function parseRetryAfterMs(res?: Response) {
  if (!res) return undefined;
  const h = res.headers.get("retry-after");
  if (!h) return undefined;

  const sec = Number(h);
  if (!Number.isNaN(sec)) return Math.max(0, sec * 1000);

  const date = Date.parse(h);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());

  return undefined;
}

export async function computeDelayMs(
  res: Response | undefined,
  retry: typeof DEFAULT_RETRY,
  attempt: number
) {
  const retryAfter = retry.respectRetryAfter ? parseRetryAfterMs(res) : undefined;
  if (retryAfter != null) return Math.min(retryAfter, retry.maxDelayMs);

  const exp = retry.minDelayMs * Math.pow(retry.factor, attempt - 1);
  const base = Math.min(exp, retry.maxDelayMs);

  if (!retry.jitter) return base;
  return Math.floor(base * (0.5 + Math.random())); // 0.5x..1.5x
}