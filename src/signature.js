// Blockfrost Secure Webhooks signature scheme, so receivers keep their existing check
// (blockfrost-js verifyWebhookSignature, blockfrost-python verify_webhook_signature, blockfrost-go VerifyWebhookSignature).
// Header: Blockfrost-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, `${t}.${body}`)>
// The JS SDK re-serialises the parsed body with JSON.stringify; Python signs the raw bytes. Sending exactly
// JSON.stringify(event) as the body satisfies both.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'Blockfrost-Signature';

export function sign(body, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

/** Verify a header against a raw body. Returns true/false; for receivers that drop the Blockfrost SDK. */
export function verify(body, header, secret, toleranceSeconds = 600, now = Math.floor(Date.now() / 1000)) {
  if (typeof header !== 'string') return false;
  let t = null;
  const sigs = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=');
    if (k === 't') t = Number(v);
    else if (k === 'v1') sigs.push(v);
  }
  if (!t || sigs.length === 0) return false;
  if (now - t > toleranceSeconds) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'));
  return sigs.some((s) => s.length === want.length && timingSafeEqual(Buffer.from(s), want));
}
