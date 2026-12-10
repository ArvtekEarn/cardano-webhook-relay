// POSTs an event the way Blockfrost did: JSON body, Blockfrost-Signature header, 3 attempts in total,
// retried on the same status codes, same body and id on every attempt.
import { sign, SIGNATURE_HEADER } from './signature.js';

export const RETRY_STATUSES = new Set([400, 408, 413, 429, 500, 502, 503, 504, 521, 522, 524]);

export async function deliver(event, webhook, {
  fetchImpl = globalThis.fetch, attempts = 3, timeoutMs = 10000, backoffMs = [2000, 5000],
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Math.floor(Date.now() / 1000),
} = {}) {
  const body = JSON.stringify(event);
  let last = { ok: false, status: 0, error: 'not sent' };
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(backoffMs[Math.min(i - 1, backoffMs.length - 1)]);
    try {
      const res = await fetchImpl(webhook.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'cardano-webhook-relay',
          [SIGNATURE_HEADER]: sign(body, webhook.secret, now()),
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status, attempts: i + 1 };
      last = { ok: false, status: res.status, error: `HTTP ${res.status}`, attempts: i + 1 };
      if (!RETRY_STATUSES.has(res.status)) return last;
    } catch (e) {
      last = { ok: false, status: 0, error: e.name === 'TimeoutError' ? 'timeout' : e.message, attempts: i + 1 };
    }
  }
  return last;
}
