function hex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateTraceparent(): string {
  const g = (globalThis as any).crypto;
  if (g?.getRandomValues) {
    const traceIdBytes = new Uint8Array(16);
    const spanIdBytes = new Uint8Array(8);
    g.getRandomValues(traceIdBytes);
    g.getRandomValues(spanIdBytes);

    // Disallow all-zero trace/span IDs
    const traceId = hex(traceIdBytes).replace(/^0+$/, "1".padStart(32, "0"));
    const spanId = hex(spanIdBytes).replace(/^0+$/, "1".padStart(16, "0"));

    return `00-${traceId}-${spanId}-01`;
  }

  // Fallback (not cryptographically strong)
  const r32 = () => Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, "0");
  const traceId = `${r32()}${r32()}${r32()}${r32()}`.slice(0, 32).replace(/^0+$/, "1".padStart(32, "0"));
  const spanId = `${r32()}${r32()}`.slice(0, 16).replace(/^0+$/, "1".padStart(16, "0"));
  return `00-${traceId}-${spanId}-01`;
}