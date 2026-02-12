import { HTTPError } from "./errors";

function truncate(s: string, max: number) {
  if (s.length <= max) return s;
  return s.slice(0, max) + "…";
}

function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}

async function readBodyTextSafe(res: Response, maxChars: number): Promise<string | undefined> {
  try {
    const txt = await res.text();
    return truncate(txt, maxChars);
  } catch {
    return undefined;
  }
}

async function readBodyJsonSafe(res: Response): Promise<unknown | undefined> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

export async function toHTTPError(res: Response, ctx?: { requestId?: string; url?: string; method?: string }) {
  // Clone so we don't consume caller's response stream.
  const clone = res.clone();

  const contentType = clone.headers.get("content-type")?.toLowerCase() ?? "";
  const maxChars = 4000;

  let bodyJson: unknown | undefined;
  let bodyText: string | undefined;

  if (contentType.includes("application/json")) {
    bodyJson = await readBodyJsonSafe(clone);
    // If JSON parse fails, fall back to text (need another clone)
    if (bodyJson === undefined) {
      bodyText = await readBodyTextSafe(res.clone(), maxChars);
    }
  } else {
    bodyText = await readBodyTextSafe(clone, maxChars);
    // Best-effort JSON parse if text looks like JSON
    if (bodyText && (bodyText.trim().startsWith("{") || bodyText.trim().startsWith("["))) {
      try {
        bodyJson = JSON.parse(bodyText);
      } catch {
        // ignore
      }
    }
  }

  return new HTTPError(res, `HTTP ${res.status} ${res.statusText}`, {
    requestId: ctx?.requestId,
    url: ctx?.url,
    method: ctx?.method,
    status: res.status,
    statusText: res.statusText,
    headers: headersToRecord(res.headers),
    bodyText,
    bodyJson,
  });
}