// Receivers keep their Blockfrost SDK check: events signed here must pass the SDKs' own verify functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { sign, verify } from '../src/signature.js';
import { envelope } from '../src/events.js';

const event = envelope({ id: 'wh-123' }, 'block', 'ff'.repeat(32), { height: 1, hash: 'ff'.repeat(32), fees: '1', note: 'é ünïcode' });
const body = JSON.stringify(event);
const secret = 'auth-token-from-dashboard';

let sdk = null;
try { sdk = await import('@blockfrost/blockfrost-js'); } catch { /* optional */ }

test('own verify: good, tampered, wrong secret, too old', () => {
  const now = 1765000000;
  const h = sign(body, secret, now);
  assert.match(h, /^t=1765000000,v1=[0-9a-f]{64}$/);
  assert.ok(verify(body, h, secret, 600, now + 10));
  assert.ok(!verify(body.replace('ünïcode', 'x'), h, secret, 600, now));
  assert.ok(!verify(body, h, 'other', 600, now));
  assert.ok(!verify(body, h, secret, 600, now + 601));
  assert.ok(!verify(body, 'garbage', secret));
});

test('blockfrost-js verifyWebhookSignature accepts our events', { skip: !sdk && 'blockfrost-js not installed' }, () => {
  const h = sign(body, secret);
  // Express-style receiver: parsed body, re-stringified by the SDK
  const ev = sdk.verifyWebhookSignature(JSON.parse(body), h, secret, 600);
  assert.equal(ev.id, event.id);
  // Raw string body
  assert.equal(sdk.verifyWebhookSignature(body, h, secret).webhook_id, 'wh-123');
  assert.throws(() => sdk.verifyWebhookSignature(body, h, 'wrong'), /signature/i);
});

const py = process.env.CWR_PYTHON || 'python3';
const pyOk = spawnSync(py, ['-c', 'import blockfrost'], { encoding: 'utf8' }).status === 0;

test('blockfrost-python verify_webhook_signature accepts our events', { skip: !pyOk && 'blockfrost-python not installed (set CWR_PYTHON)' }, () => {
  const h = sign(body, secret);
  const code = 'import sys,json\nfrom blockfrost import verify_webhook_signature\nd=json.loads(sys.stdin.read())\n' +
    'r=verify_webhook_signature(d["body"].encode(), d["h"], d["s"])\nprint("OK" if r else "NO")';
  const r = spawnSync(py, ['-c', code], { input: JSON.stringify({ body, h, s: secret }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK/);
  const bad = spawnSync(py, ['-c', code], { input: JSON.stringify({ body, h, s: 'wrong' }), encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
});
