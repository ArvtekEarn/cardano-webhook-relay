// Cross-check against machine sources, not the docs:
//  - fixtures/blockfrost/{transaction,delegation,epoch}.json: real Blockfrost webhook bodies from blockfrost-go's
//    webhook_test.go (@7c2f324, Apache-2.0); block.json + signatures.json: blockfrost-js test fixtures (@cb8c6b6).
//  - fixtures/blockfrost/openapi-schemas.json: the API response schemas (blockfrost/openapi @1d4d5d8, 0.1.93).
// We serve the captured data through a fake Blockfrost API and check the relay rebuilds the same payload,
// byte for byte (same keys, same order), and that its signatures equal Blockfrost's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BlockContext, payloadFor, envelope } from '../src/events.js';
import { sign, verify } from '../src/signature.js';
import { validatePayload } from './schema.js';
import { makeChain } from './fixtures.js';

const load = (n) => JSON.parse(readFileSync(new URL(`./fixtures/blockfrost/${n}.json`, import.meta.url), 'utf8'));
const captured = { transaction: load('transaction'), delegation: load('delegation'), epoch: load('epoch'), block: load('block') };

/** A Blockfrost API that serves exactly the data contained in a captured event. */
function sourceFrom(routes) {
  return {
    async get(path) {
      const p = path.split('?')[0];
      if (!(p in routes)) throw new Error(`no route ${p}`);
      return structuredClone(routes[p]);
    },
    async getAll(path) { return (await this.get(path)) || []; },
  };
}

function blockOf(tx, extra = {}) {
  return { hash: tx.block, height: tx.block_height, time: tx.block_time, slot: tx.slot, epoch: 469, tx_count: 1, ...extra };
}

test('transaction event: rebuilt payload equals the captured Blockfrost event byte for byte', async () => {
  const ev = captured.transaction;
  const [item] = ev.payload;
  const block = blockOf(item.tx);
  const source = sourceFrom({
    [`/blocks/${block.hash}/txs`]: [item.tx.hash],
    [`/txs/${item.tx.hash}`]: item.tx,
    [`/txs/${item.tx.hash}/utxos`]: { hash: item.tx.hash, inputs: item.inputs, outputs: item.outputs },
  });
  for (const conds of [
    [],
    [{ field: 'recipient', operator: '=', value: item.outputs[0].address }],
    [{ field: 'sender', operator: '=', value: item.inputs[1].address }],
  ]) {
    const payload = await payloadFor({ id: ev.webhook_id, type: 'transaction', conditions: conds }, new BlockContext(source, block), null);
    assert.equal(JSON.stringify(payload), JSON.stringify(ev.payload), JSON.stringify(conds));
  }
  const none = await payloadFor({ id: ev.webhook_id, type: 'transaction', conditions: [{ field: 'recipient', operator: '=', value: 'addr_test1vz09v9yfxguvlp0zsnrpa3tdtm7el8xufp3m5lsm7qxzclgmzkket' }] }, new BlockContext(source, block), null);
  assert.equal(none, null);
});

test('delegation event: tx + certificates expanded with the pool, same keys and order', async () => {
  const ev = captured.delegation;
  const [item] = ev.payload;
  const block = blockOf(item.tx);
  const certs = item.delegations.map(({ pool, ...c }) => c);
  const source = sourceFrom({
    [`/blocks/${block.hash}/txs`]: [item.tx.hash],
    [`/txs/${item.tx.hash}`]: item.tx,
    [`/txs/${item.tx.hash}/utxos`]: { hash: item.tx.hash, inputs: [], outputs: [] },
    [`/txs/${item.tx.hash}/delegations`]: certs,
    [`/pools/${certs[0].pool_id}`]: item.delegations[0].pool,
  });
  const w = { id: ev.webhook_id, type: 'delegation', conditions: [{ field: 'pool_id', operator: '=', value: certs[0].pool_id }] };
  const payload = await payloadFor(w, new BlockContext(source, block), null);
  assert.equal(JSON.stringify(payload), JSON.stringify(ev.payload));
});

test('epoch event: previous epoch in full, current epoch trimmed to 3 fields', async () => {
  const ev = captured.epoch;
  const prev = ev.payload.previous_epoch;
  const cur = { ...ev.payload.current_epoch, first_block_time: ev.payload.current_epoch.start_time + 20, last_block_time: ev.payload.current_epoch.start_time + 600, block_count: 30, tx_count: 900, output: '1', fees: '2', active_stake: '3' };
  const source = sourceFrom({ [`/epochs/${prev.epoch}`]: prev, [`/epochs/${cur.epoch}`]: cur });
  const block = { hash: 'aa'.repeat(32), height: 7300000, epoch: cur.epoch, tx_count: 0 };
  const w = { id: ev.webhook_id, type: 'epoch', conditions: [{ field: 'epoch number', operator: '=', value: String(cur.epoch) }] };
  const payload = await payloadFor(w, new BlockContext(source, block), prev.epoch);
  assert.equal(JSON.stringify(payload), JSON.stringify(ev.payload));
  assert.equal(await payloadFor(w, new BlockContext(source, block), cur.epoch), null, 'no event inside an epoch');
});

test('block event: the /blocks/{hash} object as is', async () => {
  const ev = captured.block;
  const source = sourceFrom({});
  const w = { id: ev.webhook_id, type: 'block', conditions: [{ field: 'pool id', operator: '=', value: ev.payload.slot_leader }] };
  const payload = await payloadFor(w, new BlockContext(source, ev.payload), null);
  assert.equal(JSON.stringify(payload), JSON.stringify(ev.payload));
});

test('envelope: same keys in the same order as the 2024 Blockfrost events', () => {
  for (const type of ['transaction', 'delegation', 'epoch']) {
    const ev = captured[type];
    const ours = envelope({ id: ev.webhook_id }, type, 'ff'.repeat(32), ev.payload, ev.created * 1000);
    assert.deepEqual(Object.keys(ours), Object.keys(ev), type);
    assert.equal(ours.api_version, ev.api_version);
    assert.equal(ours.created, ev.created);
    assert.match(ours.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
});

test('signature: reproduces a real Blockfrost signature, and agrees with the JS SDK on its 11 fixture cases', () => {
  const cases = load('signatures');
  const real = cases.find((c) => c.description === 'valid timestamp (+1s)');
  const t = Number(/t=(\d+)/.exec(real.header)[1]);
  assert.equal(sign(real.body, real.secret, t), real.header);
  for (const c of cases) {
    assert.equal(verify(c.body, c.header, c.secret, c.tolerance ?? 600, c.now), c.valid, c.description);
  }
});

test('captured events vs the current OpenAPI schemas: only fields added to the API since the capture are missing', () => {
  // The relay passes API objects through, so payloads follow the source's current schema. The captures are from
  // 2022 (block) and Feb 2024 (others); the fields below were added to the API later (Chang/Plomin era).
  const ADDED_LATER = new Set(['$.op_cert', '$.op_cert_counter', 'tx.treasury_donation', 'pool.calidus_key']);
  for (const type of ['block', 'transaction', 'delegation', 'epoch']) {
    const problems = validatePayload(type, captured[type].payload);
    for (const p of problems) {
      const [where, what] = p.split(': ');
      const key = where.replace(/^\$\[\d+\]\./, '').replace(/^delegations\[\d+\]\./, '');
      assert.ok(what === 'missing' && (ADDED_LATER.has(where) || ADDED_LATER.has(key)), `${type}: ${p}`);
    }
  }
});

test('events built from the fake chain validate against the current OpenAPI schemas', async () => {
  const { blocks, source } = makeChain();
  const hooks = [
    { id: 't', type: 'transaction', conditions: [] },
    { id: 'd', type: 'delegation', conditions: [] },
    { id: 'b', type: 'block', conditions: [] },
    { id: 'e', type: 'epoch', conditions: [] },
  ];
  const seen = new Set();
  let prevEpoch = null;
  for (const b of blocks.values()) {
    const ctx = new BlockContext(source, b);
    for (const w of hooks) {
      const payload = await payloadFor(w, ctx, prevEpoch);
      if (payload === null) continue;
      seen.add(w.type);
      assert.deepEqual(validatePayload(w.type, payload), [], `${w.type} at ${b.height}`);
    }
    prevEpoch = b.epoch;
  }
  assert.deepEqual([...seen].sort(), ['block', 'delegation', 'epoch', 'transaction']);
});
