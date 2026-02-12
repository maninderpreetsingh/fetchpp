import type { FetchPPEventHandler } from "./telemetry";
import type { SafeResult } from "./safe";

export type RetryOptions = {
  retries?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  factor?: number;
  jitter?: boolean;
  retryOnStatuses?: number[];
  retryOnMethods?: string[];
  respectRetryAfter?: boolean;
  maxTotalTimeMs?: number;
};

export type FetchPPOptions = RequestInit & {
  timeoutMs?: number;
  retry?: RetryOptions;
  throwHttpErrors?: boolean;
  requestId?: string;

  dedupe?: boolean;         // default true for GET/HEAD if middleware enabled
  circuitBreaker?: boolean; // default true if middleware enabled

  cache?: boolean;          // default true for GET/HEAD if middleware enabled
  cacheMode?: "default" | "no-store" | "reload"; // default "default"
};

export type FetchPPContext = {
  attempt: number;
  requestId: string;
  startTimeMs: number;
  emit?: FetchPPEventHandler;
};

export type FetchPPHandler = (url: string, init: RequestInit, ctx: FetchPPContext) => Promise<Response>;
export type FetchPPMiddleware = (next: FetchPPHandler) => FetchPPHandler;

export type CreateClientOptions = {
  baseUrl?: string;
  headers?: Record<string, string>;
  concurrency?: number;
  concurrencyPerHost?: number;
  retry?: RetryOptions;
  middleware?: FetchPPMiddleware[];
  onEvent?: FetchPPEventHandler;
};

export type FetchPPClient = {
  fetch: (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => Promise<Response>;

  ok: (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => Promise<Response>;

  expectJson: <T = any>(input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => Promise<T>;

  safeJson: <T = any>(input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => Promise<SafeResult<T>>;

  json: <T = any>(input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => Promise<T>;
  text: (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => Promise<string>;
  arrayBuffer: (input: string, options?: FetchPPOptions & { onEvent?: FetchPPEventHandler }) => Promise<ArrayBuffer>;
  map: <T, R>(
    items: T[],
    fn: (item: T, idx: number) => Promise<R>,
    opts?: { concurrency?: number }
  ) => Promise<R[]>;
};