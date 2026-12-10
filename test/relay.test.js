import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelay } from '../src/relay.js';
import { normalizeConfig } from '../src/config.js';
import { memoryState, fileState } from '../src/state.js';
import { createSource } from '../src/source.js';
import { deliver } from '../src/deliver.js';
import { makeChain, serveChain, ADDR_A, STAKE_A, POOL, UNIT } from './fixtures.js';

let sdk = null;
try { sdk = await import('@blockfrost/blockfrost-js'); } catch { /* optional */ }

const fast = { sleep: async () => {}, backoffMs: [0, 0] };

function collector() {
  const got = [];
  return { got, deliver: async (event, w) => { got.push({ w: w.id, event: structuredClone(event) }); return { ok: true, status: 200 }; } };
}

function cfg(webhooks, extra = {}) {
  return normalizeConfig({ source: { baseUrl: 'http://x' }, webhooks: webhooks.map((w) => ({ url: 'http://r/h', secret: 's', ...w })), ...extra });
}

test('transaction, block, epoch and delegation events from startHeight, payload shapes as Blockfrost', async () => {
  const chain = makeChain();
  const c = collector();
  const config = cfg([
    { id: 'tx', type: 'transaction', startHeight: 101, conditions: [{ field: 'recipient', value: STAKE_A }] },
    { id: 'blk', type: 'block', startHeight: 101, conditions: [{ field: 'height', operator: '>=', value: 109 }] },
    { id: 'ep', type: 'epoch', startHeight: 101 },
    { id: 'del', type: 'delegation', startHeight: 101, conditions: [{ field: 'pool id', value: POOL }, { field: '$.pool.live_saturation', operator: '>', value: 0.9 }] },
  ]);
  const relay = createRelay({ source: chain.source, config, state: memoryState(), deliver: c.deliver });
  await relay.tick();

  const by = (id) => c.got.filter((g) => g.w === id).map((g) => g.event);
  const tx = by('tx');
  assert.deepEqual(tx.map((e) => e.payload[0].tx.block_height), [102, 103]);
  assert.equal(tx[1].payload.length, 1, 'only the matching transaction of block 103');
  assert.deepEqual(Object.keys(tx[1].payload[0]), ['tx', 'inputs', 'outputs']);
  assert.equal(tx[1].payload[0].outputs[0].amount[1].unit, UNIT);
  for (const e of tx) {
    assert.deepEqual(Object.keys(e), ['id', 'webhook_id', 'created', 'api_version', 'type', 'payload']);
    assert.equal(e.api_version, 1);
    assert.equal(e.type, 'transaction');
  }
  assert.deepEqual(by('blk').map((e) => e.payload.height), [109, 110]);
  const ep = by('ep');
  assert.equal(ep.length, 1);
  assert.equal(ep[0].payload.previous_epoch.epoch, 500);
  assert.deepEqual(ep[0].payload.current_epoch, { epoch: 501, start_time: 2, end_time: 3 });
  const del = by('del');
  assert.equal(del.length, 1);
  assert.equal(del[0].payload[0].delegations[0].pool.pool_id, POOL);
  assert.equal(del[0].payload[0].delegations[0].address, STAKE_A);
});

test('confirmations, first start at tip, cursor persists, no duplicates', async () => {
  const chain = makeChain({ to: 110 });
  const c = collector();
  const config = cfg([{ id: 'b', type: 'block', confirmations: 3 }]);
  const state = memoryState();
  const relay = createRelay({ source: chain.source, config, state, deliver: c.deliver });
  await relay.tick();
  assert.equal(c.got.length, 0, 'first run starts at the confirmed tip, no backfill');
  assert.equal(state.data.cursors.b.height, 107);
  const chain2 = makeChain({ to: 112 });
  const relay2 = createRelay({ source: chain2.source, config, state, deliver: c.deliver });
  await relay2.tick();
  assert.deepEqual(c.got.map((g) => g.event.payload.height), [108, 109]);
  await relay2.tick();
  assert.equal(c.got.length, 2);
});

test('rollback: re-processes the replaced blocks, same ids for unchanged blocks', async () => {
  const c = collector();
  const config = cfg([{ id: 'b', type: 'block', startHeight: 101 }]);
  const state = memoryState();
  await createRelay({ source: makeChain({ to: 106 }).source, config, state, deliver: c.deliver }).tick();
  assert.equal(c.got.length, 6);
  // blocks from 105 are replaced by a fork
  const forked = makeChain({ to: 107, fork: { at: 105, tag: 'f' } });
  await createRelay({ source: forked.source, config, state, deliver: c.deliver }).tick();
  const heights = c.got.slice(6).map((g) => g.event.payload.height);
  assert.deepEqual(heights, [105, 106, 107]);
  assert.equal(c.got.at(-1).event.payload.hash, forked.blocks.get(107).hash);
  assert.notEqual(c.got[4].event.id, c.got[6].event.id, 'new block hash, new id');
});

test('failed deliveries are kept and can be replayed', async () => {
  const chain = makeChain();
  let up = false;
  const sent = [];
  const d = async (event) => { if (!up) return { ok: false, error: 'HTTP 503' }; sent.push(event.id); return { ok: true }; };
  const config = cfg([{ id: 'b', type: 'block', startHeight: 109 }]);
  const state = memoryState();
  const relay = createRelay({ source: chain.source, config, state, deliver: d });
  await relay.tick();
  assert.equal(state.data.failed.length, 2);
  assert.equal(state.data.cursors.b.height, 110, 'a failing receiver does not block the chain');
  up = true;
  assert.deepEqual(await relay.replayFailed(), { sent: 2, left: 0 });
  assert.equal(sent.length, 2);
});

test('only fetches transactions when a webhook needs them', async () => {
  const chain = makeChain();
  const config = cfg([{ id: 'b', type: 'block', startHeight: 101 }]);
  await createRelay({ source: chain.source, config, state: memoryState(), deliver: collector().deliver }).tick();
  assert.ok(chain.source.calls.every((p) => p.startsWith('/blocks/')), chain.source.calls.join(' '));
});

test('end to end over HTTP: paced source with 429s, signed POSTs verified by blockfrost-js, file state', async () => {
  const chain = makeChain();
  const api = await serveChain(chain, { key: 'demeter-key', fail429: 2 });
  const received = [];
  const receiver = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const header = req.headers['blockfrost-signature'];
      try {
        const ev = sdk ? sdk.verifyWebhookSignature(JSON.parse(raw), header, 'tok') : JSON.parse(raw);
        received.push(ev);
        res.writeHead(received.length === 1 ? 500 : 200); // first attempt fails once: retried with same id
        res.end('{}');
      } catch (e) { res.writeHead(400); res.end(e.message); }
    });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'cwr-'));
  try {
    const config = normalizeConfig({
      source: { baseUrl: api.url, projectId: 'env:K', rps: 50 },
      stateFile: join(dir, 'state.json'),
      webhooks: [{ id: 'tx', url: `http://127.0.0.1:${receiver.address().port}/hook`, secret: 'env:S', type: 'transaction', startHeight: 101, conditions: [{ field: 'recipient', value: ADDR_A }] }],
    }, { K: 'demeter-key', S: 'tok' });
    const source = createSource({ ...config.source, sleep: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 25))) });
    const state = fileState(config.stateFile);
    const relay = createRelay({ source, config, state, deliverOpts: fast });
    const r = await relay.tick();
    assert.equal(r.processed, 10);
    assert.equal(received.length, 3, '2 events, first one sent twice');
    assert.equal(received[0].id, received[1].id);
    assert.deepEqual(received.slice(1).map((e) => e.payload[0].tx.block_height), [102, 103]);
    assert.equal(JSON.parse(readFileSync(config.stateFile, 'utf8')).cursors.tx.height, 110);
    const gaps = api.seen.slice(1).map((s, i) => s.at - api.seen[i].at);
    assert.ok(gaps.every((g) => g >= 15), `requests paced at <= 50/s (min gap ${Math.min(...gaps)} ms)`);
  } finally {
    api.server.close(); receiver.close();
  }
});

test('deliver: retries only Blockfrost retry statuses, signs every attempt', async () => {
  const statuses = [404];
  let n = 0;
  const f = async (_u, init) => { n++; assert.match(init.headers['Blockfrost-Signature'], /^t=\d+,v1=/); return { status: statuses.shift() ?? 200 }; };
  const r = await deliver({ id: 'x' }, { url: 'http://h', secret: 's' }, { fetchImpl: f, ...fast });
  assert.equal(r.ok, false); assert.equal(n, 1, '404 is not retried');
  n = 0; statuses.push(502, 429);
  const r2 = await deliver({ id: 'x' }, { url: 'http://h', secret: 's' }, { fetchImpl: f, ...fast });
  assert.ok(r2.ok); assert.equal(n, 3);
});

test('config: env secrets, ids, types', () => {
  assert.throws(() => normalizeConfig({ source: { baseUrl: 'x' }, webhooks: [{ id: 'a', url: 'http://h', type: 'block', secret: 'env:NOPE' }] }, {}), /NOPE/);
  assert.throws(() => normalizeConfig({ source: { baseUrl: 'x' }, webhooks: [{ id: 'a', url: 'http://h', type: 'mempool', secret: 's' }] }), /type/);
  assert.throws(() => normalizeConfig({ source: { baseUrl: 'x' }, webhooks: [{ url: 'http://h', type: 'block', secret: 's' }] }), /id/);
  assert.throws(() => normalizeConfig({ source: { baseUrl: 'x' }, webhooks: [{ id: 'a', url: 'http://h', type: 'block', secret: 's' }, { id: 'a', url: 'http://h', type: 'block', secret: 's' }] }), /duplicate/);
});
