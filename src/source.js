// Client for any Blockfrost-compatible API (Demeter "blockfrost-m1" ports, self-hosted blockfrost-backend-ryo,
// Dolos minibf, or Blockfrost itself until it closes). Paces itself: Demeter answers 429 with an empty body and
// no Retry-After, so the client must stay under the port's rate (free tier: 5 req/s).
export class SourceError extends Error {
  constructor(message, status, path) { super(message); this.status = status; this.path = path; }
}

export function createSource({
  baseUrl, projectId, rps = 4, maxRetries = 6, fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 20000, headerName = 'project_id',
} = {}) {
  if (!baseUrl) throw new Error('source.baseUrl is required');
  const base = baseUrl.replace(/\/+$/, '');
  const gap = rps > 0 ? 1000 / rps : 0;
  let next = 0;
  let calls = 0;

  async function pace() {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + gap;
    if (wait > 0) await sleep(wait);
  }

  async function get(path) {
    for (let attempt = 0; ; attempt++) {
      await pace();
      calls++;
      let res;
      try {
        const headers = { accept: 'application/json', 'user-agent': 'cardano-webhook-relay' };
        if (projectId) headers[headerName] = projectId;
        res = await fetchImpl(base + path, { headers, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        if (attempt >= maxRetries) throw new SourceError(`network error on ${path}: ${e.message}`, 0, path);
        await sleep(Math.min(30000, 1000 * 2 ** attempt));
        continue;
      }
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= maxRetries) throw new SourceError(`HTTP ${res.status} on ${path}`, res.status, path);
        await sleep(Math.min(30000, 1000 * 2 ** attempt));
        continue;
      }
      if (!res.ok) throw new SourceError(`HTTP ${res.status} on ${path}`, res.status, path);
      return res.json();
    }
  }

  /** All pages of a list endpoint (Blockfrost pages hold up to 100 items). */
  async function getAll(path, { max = 100000 } = {}) {
    const out = [];
    for (let page = 1; out.length < max; page++) {
      const sep = path.includes('?') ? '&' : '?';
      const items = await get(`${path}${sep}count=100&page=${page}`);
      if (!items || items.length === 0) break;
      out.push(...items);
      if (items.length < 100) break;
    }
    return out;
  }

  return { get, getAll, get calls() { return calls; }, baseUrl: base };
}
