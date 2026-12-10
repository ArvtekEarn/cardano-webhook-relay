import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listPins, downloadPins, pinRemote } from '../src/ipfs.js';

const pins = [
  { time_created: 1, time_pinned: 2, ipfs_hash: 'QmA', size: '3', state: 'pinned' },
  { time_created: 1, time_pinned: 2, ipfs_hash: 'QmB', size: '3', state: 'unpinned' },
  { time_created: 1, time_pinned: 2, ipfs_hash: 'QmC', size: '3', state: 'queued' },
];

test('listPins keeps pinned and queued unless --all', async () => {
  const src = { getAll: async (p) => { assert.equal(p, '/ipfs/pin/list'); return pins; } };
  assert.deepEqual((await listPins(src)).map((p) => p.ipfs_hash), ['QmA', 'QmC']);
  assert.equal((await listPins(src, { includeAll: true })).length, 3);
});

test('downloadPins saves files via the gateway, skips existing, reports failures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pins-'));
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(url); assert.equal(init.headers.project_id, 'ipfsKey');
    if (url.endsWith('QmC')) return { ok: false, status: 404 };
    return { ok: true, arrayBuffer: async () => new TextEncoder().encode('hello').buffer };
  };
  const r = await downloadPins([pins[0], pins[2]], { projectId: 'ipfsKey', dir, fetchImpl, baseUrl: 'https://ipfs.example/api/v0' });
  assert.deepEqual(urls, ['https://ipfs.example/api/v0/ipfs/gateway/QmA', 'https://ipfs.example/api/v0/ipfs/gateway/QmC']);
  assert.equal(readFileSync(join(dir, 'QmA'), 'utf8'), 'hello');
  assert.deepEqual(r.map((x) => x.ok), [true, false]);
  const again = await downloadPins([pins[0]], { projectId: 'ipfsKey', dir, fetchImpl });
  assert.ok(again[0].skipped);
});

test('pinRemote posts Pinning Service API requests', async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://psa.example/v1/pins');
    assert.equal(init.headers.authorization, 'Bearer T');
    bodies.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ status: 'queued' }) };
  };
  const r = await pinRemote([pins[0]], { psaUrl: 'https://psa.example/v1/', token: 'T', fetchImpl });
  assert.equal(bodies[0].cid, 'QmA');
  assert.equal(r[0].status, 'queued');
});
