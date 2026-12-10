// A small fake chain served through the Blockfrost API paths the relay uses.
import http from 'node:http';
import { createHash } from 'node:crypto';

export const ADDR_A = 'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x';
export const STAKE_A = 'stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw';
export const ADDR_B = 'addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8';
export const POLICY = '7eae28af2208be856f7a119668ae52a49b73725e326dc16579dcc373';
export const UNIT = POLICY + '504154415445';
export const POOL = 'pool1pu5jlj4q9w9jlxeu370a3c9myx47md5j5m2str0naunn2q3lkdy';

const h64 = (s) => createHash('sha256').update(String(s)).digest('hex');

export function makeChain({ from = 100, to = 110, epochSwitchAt = 105, fork = null } = {}) {
  const blocks = new Map(), txs = new Map(), utxos = new Map(), dels = new Map(), blockTxs = new Map();
  let prev = null;
  for (let h = from; h <= to; h++) {
    const tag = fork && h >= fork.at ? `${fork.tag}-${h}` : `b${h}`;
    const hash = h64(tag);
    const epoch = h >= epochSwitchAt ? 501 : 500;
    const txHashes = [];
    const mk = (i, outAddr, amount, delegation) => {
      const th = h64(`${tag}-t${i}`);
      txHashes.push(th);
      txs.set(th, { hash: th, block: hash, block_height: h, block_time: 1700000000 + h * 20, slot: h * 20, index: i,
        output_amount: amount, fees: '170000', deposit: '0', size: 300, invalid_before: null, invalid_hereafter: null,
        utxo_count: 2, withdrawal_count: 0, mir_cert_count: 0, delegation_count: delegation ? 1 : 0, stake_cert_count: 0,
        pool_update_count: 0, pool_retire_count: 0, asset_mint_or_burn_count: amount.length > 1 ? 1 : 0, redeemer_count: 0,
        valid_contract: true, treasury_donation: '0' });
      utxos.set(th, { hash: th,
        inputs: [{ address: ADDR_B, amount: [{ unit: 'lovelace', quantity: '9000000' }], tx_hash: h64('src'), output_index: 0, data_hash: null, inline_datum: null, reference_script_hash: null, collateral: false, reference: false }],
        outputs: [{ address: outAddr, amount, output_index: 0, data_hash: null, inline_datum: null, collateral: false, reference_script_hash: null, consumed_by_tx: null }] });
      if (delegation) dels.set(th, [{ index: 0, cert_index: 0, address: STAKE_A, pool_id: POOL, active_epoch: epoch + 2 }]);
    };
    if (h === 102) mk(0, ADDR_A, [{ unit: 'lovelace', quantity: '5000000' }]);
    if (h === 103) { mk(0, ADDR_B, [{ unit: 'lovelace', quantity: '2000000' }]); mk(1, ADDR_A, [{ unit: 'lovelace', quantity: '1500000' }, { unit: UNIT, quantity: '42' }]); }
    if (h === 106) mk(0, ADDR_B, [{ unit: 'lovelace', quantity: '3000000' }], true);
    blocks.set(h, { time: 1700000000 + h * 20, height: h, hash, slot: h * 20, epoch, epoch_slot: h, slot_leader: POOL,
      size: 1000 + h, tx_count: txHashes.length, output: '0', fees: String(170000 * txHashes.length), block_vrf: 'vrf_vk1x', op_cert: h64(`op${h}`), op_cert_counter: '7',
      previous_block: prev, next_block: null, confirmations: to - h });
    blockTxs.set(hash, txHashes);
    prev = hash;
  }
  const byHash = new Map([...blocks.values()].map((b) => [b.hash, b]));
  const epochs = {
    500: { epoch: 500, start_time: 1, end_time: 2, first_block_time: 1, last_block_time: 2, block_count: 5, tx_count: 3, output: '1', fees: '2', active_stake: '3' },
    501: { epoch: 501, start_time: 2, end_time: 3, first_block_time: 2, last_block_time: null, block_count: 1, tx_count: 0, output: '0', fees: '0', active_stake: '3' },
  };
  const pools = { [POOL]: { pool_id: POOL, hex: 'aa', vrf_key: 'bb', blocks_minted: 10, blocks_epoch: 1, live_stake: '1', live_size: 0.1, live_saturation: 0.95, live_delegators: 5, active_stake: '1', active_size: 0.1, declared_pledge: '1', live_pledge: '1', margin_cost: 0.01, fixed_cost: '340000000', reward_account: STAKE_A, owners: [], registration: [], retirement: [], calidus_key: null } };

  function route(path) {
    const [p, qs] = path.split('?');
    const page = Number(new URLSearchParams(qs || '').get('page') || 1);
    let m;
    if (p === '/blocks/latest') return blocks.get(to);
    if ((m = /^\/blocks\/([^/]+)\/txs$/.exec(p))) { const b = /^\d+$/.test(m[1]) ? blocks.get(+m[1]) : byHash.get(m[1]); return b ? (page === 1 ? blockTxs.get(b.hash) : []) : null; }
    if ((m = /^\/blocks\/([^/]+)$/.exec(p))) return (/^\d+$/.test(m[1]) ? blocks.get(+m[1]) : byHash.get(m[1])) ?? null;
    if ((m = /^\/txs\/([^/]+)\/utxos$/.exec(p))) return utxos.get(m[1]) ?? null;
    if ((m = /^\/txs\/([^/]+)\/delegations$/.exec(p))) return dels.get(m[1]) ?? [];
    if ((m = /^\/txs\/([^/]+)$/.exec(p))) return txs.get(m[1]) ?? null;
    if ((m = /^\/epochs\/(\d+)$/.exec(p))) return epochs[m[1]] ?? null;
    if ((m = /^\/pools\/([^/]+)$/.exec(p))) return pools[m[1]] ?? null;
    return undefined;
  }

  const calls = [];
  const source = {
    calls,
    async get(path) { calls.push(path); const r = route(path); if (r === undefined) throw new Error(`no route ${path}`); return r === null ? null : structuredClone(r); },
    async getAll(path) { const r = await this.get(path + '?count=100&page=1'); return r || []; },
  };
  return { blocks, source, route, to };
}

/** Serve the chain over HTTP like Demeter: project_id header, optional 429s with empty body. */
export function serveChain(chain, { key = 'k', fail429 = 0 } = {}) {
  let left429 = fail429;
  const seen = [];
  const server = http.createServer((req, res) => {
    const path = req.url.replace(/^\/api\/v0/, '');
    seen.push({ path, at: Date.now() });
    if (req.headers.project_id !== key) { res.writeHead(401); return res.end(); }
    if (left429 > 0) { left429--; res.writeHead(429); return res.end(); }
    const r = chain.route(path);
    if (r === undefined || r === null) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"status_code":404}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}/api/v0` })));
}
