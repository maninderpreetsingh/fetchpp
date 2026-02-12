import { toHTTPError } from "./response_utils";
import type { FetchPPOptions } from "./types";

export type SafeResult<T> =
  | { ok: true; data: T; status: number; headers: Headers }
  | { ok: false; error: unknown; status?: number; headers?: Headers };

export async function safeJsonFromResponse<T>(res: Response): Promise<SafeResult<T>> {
  if (!res.ok) {
    return { ok: false, error: await toHTTPError(res), status: res.status, headers: res.headers };
  }

  try {
    const data = (await res.json()) as T;
    return { ok: true, data, status: res.status, headers: res.headers };
  } catch (e) {
    return { ok: false, error: e, status: res.status, headers: res.headers };
  }
}

export type SafeJsonOptions = FetchPPOptions & {
  // If true, non-2xx becomes ok:false (default). If false, will still try parsing json.
  requireOk?: boolean;
};