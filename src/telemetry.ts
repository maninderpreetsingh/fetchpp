export type FetchPPEvent =
  | {
      type: "request_start";
      requestId: string;
      url: string;
      method: string;
      attempt: number;
      startTimeMs: number;
    }
  | {
      type: "request_end";
      requestId: string;
      url: string;
      method: string;
      attempt: number;
      startTimeMs: number;
      endTimeMs: number;
      durationMs: number;
      status?: number;
      ok?: boolean;
    }
  | {
      type: "request_error";
      requestId: string;
      url: string;
      method: string;
      attempt: number;
      startTimeMs: number;
      endTimeMs: number;
      durationMs: number;
      error: unknown;
    }
  | {
      type: "dedupe_hit";
      requestId: string;
      url: string;
      method: string;
      attempt: number;
      key: string;
    }
  | {
      type: "cache_hit";
      requestId: string;
      url: string;
      method: string;
      key: string;
    }
  | {
      type: "cache_revalidate";
      requestId: string;
      url: string;
      method: string;
      key: string;
      etag?: string;
    }
  | {
      type: "cache_304";
      requestId: string;
      url: string;
      method: string;
      key: string;
      etag?: string;
    }
  | {
      type: "circuit_open";
      requestId: string;
      url: string;
      method: string;
      attempt: number;
      key: string;
      openUntilMs: number;
    }
  | {
      type: "circuit_state";
      key: string;
      state: "closed" | "open" | "half_open";
    };

export type FetchPPEventHandler = (e: FetchPPEvent) => void;

export function nowMs() {
  return Date.now();
}