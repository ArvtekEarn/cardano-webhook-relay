import test from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../src/jsonpath.js';
import { matches, validateConditions } from '../src/conditions.js';
import { ADDR_A, ADDR_B, STAKE_A, POLICY, UNIT, POOL } from './fixtures.js';

const item = {
  tx: { hash: 'ab', asset_mint_or_burn_count: 1, fees: '170000', valid_contract: true },
  inputs: [{ address: ADDR_B, tx_hash: 'cafe', amount: [{ unit: 'lovelace', quantity: '9000000' }] }],
  outputs: [
    { address: ADDR_A, amount: [{ unit: 'lovelace', quantity: '1500000' }, { unit: UNIT, quantity: '42' }] },
    { address: ADDR_B, amount: [{ unit: 'lovelace', quantity: '7000000' }] },
  ],
};

test('jsonpath subset', () => {
  assert.deepEqual(query(item, '$.tx.fees'), ['170000']);
  assert.deepEqual(query(item, '$.inputs..tx_hash'), ['cafe']);
  assert.deepEqual(query(item, '$.outputs[1].address'), [ADDR_B]);
  assert.deepEqual(query(item, '$.outputs[-1].address'), [ADDR_B]);
  assert.deepEqual(query(item, "$['tx']['hash']"), ['ab']);
  assert.equal(query(item, '$.outputs[*].amount[*].unit').length, 3);
  assert.equal(query(item, '$..quantity').length, 4);
  assert.deepEqual(query(item, '$.nope.deeper'), []);
  assert.throws(() => query(item, '$.outputs[?(@.x)]'), /disabled/);
  assert.throws(() => query(item, 'tx.fees'), /start with/);
});

test('predefined transaction fields', () => {
  assert.ok(matches('transaction', item, [{ field: 'recipient', value: ADDR_A }]));
  assert.ok(matches('transaction', item, [{ field: 'recipient', value: STAKE_A }]), 'stake address matches its base address');
  assert.ok(!matches('transaction', item, [{ field: 'sender', value: STAKE_A }]));
  assert.ok(matches('transaction', item, [{ field: 'sender', value: ADDR_B }]));
  assert.ok(matches('transaction', item, [{ field: 'policy id', value: POLICY }]));
  assert.ok(matches('transaction', item, [{ field: 'asset hex', value: UNIT }]));
  assert.ok(matches('transaction', item, [{ field: 'fingerprint', value: 'asset13n25uv0yaf5kus35fm2k86cqy60z58d9xmde92' }]));
  assert.ok(matches('transaction', item, [{ field: 'quantity', operator: '>=', value: '7000000' }]));
  assert.ok(!matches('transaction', item, [{ field: 'quantity', operator: '>', value: '7000000' }]));
  assert.ok(matches('transaction', item, [{ field: 'asset', value: UNIT }, { field: 'quantity', operator: '=', value: '42' }]));
  assert.ok(!matches('transaction', item, [{ field: 'asset', value: UNIT }, { field: 'quantity', operator: '>', value: '42' }]));
});

test('AND logic, != and JSONPath with numbers, booleans and big integers', () => {
  assert.ok(matches('transaction', item, [{ field: '$.tx.asset_mint_or_burn_count', operator: '>', value: '0' }]));
  assert.ok(!matches('transaction', item, [{ field: 'recipient', value: ADDR_A }, { field: '$.tx.fees', operator: '<', value: '1000' }]));
  assert.ok(matches('transaction', item, [{ field: '$.tx.valid_contract', value: 'true' }]));
  assert.ok(matches('transaction', item, [{ field: 'recipient', operator: '!=', value: 'addr1other' }]));
  assert.ok(!matches('transaction', item, [{ field: 'recipient', operator: '!=', value: ADDR_A }]));
  assert.ok(matches('transaction', { tx: { q: '45000000000000000001' } }, [{ field: '$.tx.q', operator: '>', value: '45000000000000000000' }]));
  assert.ok(matches('delegation', { pool: { live_saturation: 0.95 } }, [{ field: '$.pool.live_saturation', operator: '>', value: '0.9' }]));
});

test('block, epoch and delegation fields', () => {
  const b = { slot_leader: POOL, tx_count: 3, size: 1200, height: 10, fees: '510000', output: '9' };
  assert.ok(matches('block', b, [{ field: 'pool id', value: POOL }, { field: 'tx count', operator: '>=', value: 3 }]));
  assert.ok(!matches('block', b, [{ field: 'size', operator: '>', value: 5000 }]));
  assert.ok(matches('epoch', { current_epoch: { epoch: 501 } }, [{ field: 'epoch', value: '501' }]));
  assert.ok(matches('delegation', { pool_id: POOL }, [{ field: 'pool_id', value: POOL }]));
});

test('validation', () => {
  assert.ok(validateConditions('transaction', [{ field: 'recipient', value: 'x' }]));
  assert.throws(() => validateConditions('block', [{ field: 'recipient', value: 'x' }]), /Unknown field/);
  assert.throws(() => validateConditions('block', [{ field: 'height', operator: '~', value: 1 }]), /operator/);
  assert.throws(() => validateConditions('block', Array(6).fill({ field: 'height', value: 1 })), /at most 5/);
  assert.throws(() => validateConditions('block', [{ field: '$.a[?(@.b)]', value: 1 }]), /disabled/);
});
