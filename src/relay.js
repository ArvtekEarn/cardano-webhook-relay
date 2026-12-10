// The polling loop. Each webhook has its own cursor; a block is processed for a webhook once it has the
// webhook's number of confirmations. Rollbacks: if a block's previous_block is not the hash we last saw,
// the cursor steps back and re-processes; event ids are deterministic, so receivers deduplicate.
import { BlockContext, payloadFor, envelope } from './events.js';
import { deliver as defaultDeliver } from './deliver.js';

const MAX_FAILED = 1000;
const ROLLBACK_DEPTH = 30;

export function createRelay({ source, config, state, deliver = defaultDeliver, deliverOpts = {}, log = () => {}, now = Date.now }) {
  const cache = new Map(); // height -> Promise<BlockContext|null>

  function ctxAt(height) {
    if (!cache.has(height)) {
      cache.set(height, source.get(`/blocks/${height}`).then((b) => (b ? new BlockContext(source, b) : null)));
      if (cache.size > 200) cache.delete(cache.keys().next().value);
    }
    return cache.get(height);
  }

  async function processWebhook(w, tip) {
    const target = tip.height - w.confirmations;
    let cur = state.data.cursors[w.id];
    if (!cur) {
      const start = w.startHeight != null ? w.startHeight - 1 : target;
      const b = (await ctxAt(start))?.block;
      cur = state.data.cursors[w.id] = { height: start, hash: b?.hash ?? null, epoch: b?.epoch ?? null, recent: b ? { [start]: b.hash } : {} };
      state.save();
      log(`webhook ${w.id}: starting after block ${cur.height}`);
    }
    let done = 0;
    while (cur.height < target && done < config.maxBlocksPerTick) {
      const ctx = await ctxAt(cur.height + 1);
      if (!ctx) break;
      const { block } = ctx;
      if (cur.hash && block.previous_block && block.previous_block !== cur.hash) {
        // Rollback: walk back to the last height whose hash the source still agrees with.
        const recent = cur.recent || {};
        let h = cur.height;
        cache.clear();
        while (h > cur.height - ROLLBACK_DEPTH) {
          const b = (await ctxAt(h))?.block;
          if (b && recent[h] === b.hash) break;
          h--;
        }
        log(`webhook ${w.id}: rollback at ${block.height}, resuming after ${h}`);
        cur.height = h;
        cur.hash = recent[h] ?? null;
        state.save();
        continue;
      }
      const payload = await payloadFor(w, ctx, cur.epoch);
      if (payload !== null) {
        const event = envelope(w, w.type, block.hash, payload, now());
        const r = await deliver(event, w, deliverOpts);
        log(`webhook ${w.id}: ${w.type} at ${block.height} -> ${r.ok ? 'delivered' : 'FAILED ' + r.error}`);
        if (!r.ok) {
          state.data.failed.push({ webhook_id: w.id, height: block.height, error: r.error, at: Math.floor(now() / 1000), event });
          if (state.data.failed.length > MAX_FAILED) state.data.failed.splice(0, state.data.failed.length - MAX_FAILED);
        }
      }
      cur.height = block.height;
      cur.hash = block.hash;
      cur.epoch = block.epoch;
      cur.recent = { ...(cur.recent || {}), [block.height]: block.hash };
      for (const k of Object.keys(cur.recent)) if (Number(k) <= block.height - ROLLBACK_DEPTH) delete cur.recent[k];
      state.save();
      done++;
    }
    return done;
  }

  async function tick() {
    const tip = await source.get('/blocks/latest');
    if (!tip) throw new Error('source returned no latest block');
    let processed = 0;
    for (const w of config.webhooks) if (w.enabled) processed += await processWebhook(w, tip);
    return { tip: tip.height, processed };
  }

  async function replayFailed() {
    const keep = [];
    let sent = 0;
    for (const f of state.data.failed) {
      const w = config.webhooks.find((x) => x.id === f.webhook_id);
      if (!w) { keep.push(f); continue; }
      const r = await deliver(f.event, w, deliverOpts);
      if (r.ok) sent++; else keep.push({ ...f, error: r.error });
    }
    state.data.failed = keep;
    state.save();
    return { sent, left: keep.length };
  }

  return { tick, replayFailed };
}
