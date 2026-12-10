// Blockfrost IPFS closes on 30 Dec 2026 with no transfer tool. This lists your pins, downloads them through
// Blockfrost's gateway, and/or asks any IPFS Pinning Service API provider (Filebase, Pinata, ...) to pin the same CIDs
// while Blockfrost's nodes can still serve them.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const BLOCKFROST_IPFS = 'https://ipfs.blockfrost.io/api/v0';

export async function listPins(source, { includeAll = false } = {}) {
  const pins = await source.getAll('/ipfs/pin/list');
  return includeAll ? pins : pins.filter((p) => p.state === 'pinned' || p.state === 'queued');
}

export async function downloadPins(pins, { baseUrl = BLOCKFROST_IPFS, projectId, dir, fetchImpl = globalThis.fetch, log = () => {} }) {
  mkdirSync(dir, { recursive: true });
  const results = [];
  for (const p of pins) {
    const cid = p.ipfs_hash;
    const file = join(dir, cid);
    if (existsSync(file)) { results.push({ cid, ok: true, skipped: true }); continue; }
    try {
      const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/ipfs/gateway/${cid}`, { headers: { project_id: projectId } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      results.push({ cid, ok: true });
      log(`downloaded ${cid}`);
    } catch (e) {
      results.push({ cid, ok: false, error: e.message });
      log(`FAILED ${cid}: ${e.message}`);
    }
  }
  return results;
}

/** Pin each CID on an IPFS Pinning Service API endpoint (POST {psaUrl}/pins {cid, name}). */
export async function pinRemote(pins, { psaUrl, token, fetchImpl = globalThis.fetch, log = () => {} }) {
  const results = [];
  for (const p of pins) {
    const cid = p.ipfs_hash;
    try {
      const res = await fetchImpl(`${psaUrl.replace(/\/+$/, '')}/pins`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ cid, name: p.name || `blockfrost-${cid}`, meta: { source: 'blockfrost-ipfs', time_pinned: String(p.time_pinned ?? '') } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json().catch(() => ({}));
      results.push({ cid, ok: true, status: body.status });
      log(`requested pin ${cid}: ${body.status ?? 'ok'}`);
    } catch (e) {
      results.push({ cid, ok: false, error: e.message });
      log(`FAILED ${cid}: ${e.message}`);
    }
  }
  return results;
}
