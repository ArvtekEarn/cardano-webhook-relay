// Builds Blockfrost Secure Webhooks event payloads from a Blockfrost-compatible API.
// Shapes follow https://blockfrost.dev/start-building/webhooks/webhooks-events :
//   block:       the Block object (GET /blocks/{hash})
//   transaction: [{ tx, inputs, outputs }]  (GET /txs/{hash}, GET /txs/{hash}/utxos), only matching items
//   delegation:  [{ tx, delegations: [{ index, cert_index, address, pool_id, active_epoch, pool }] }], only matching certs
//   epoch:       { previous_epoch: <Epoch object>, current_epoch: { epoch, start_time, end_time } }
import { createHash } from 'node:crypto';
import { matches } from './conditions.js';

export const EVENT_TYPES = ['transaction', 'block', 'epoch', 'delegation'];

/** Lazily fetched data for one block, shared by all webhooks looking at it. */
export class BlockContext {
  constructor(source, block) {
    this.source = source;
    this.block = block;
    this._txs = null;
    this._pools = new Map();
  }

  async txItems() {
    if (!this._txs) {
      this._txs = (async () => {
        if (!this.block.tx_count) return [];
        const hashes = await this.source.getAll(`/blocks/${this.block.hash}/txs`);
        const items = [];
        for (const h of hashes) {
          const tx = await this.source.get(`/txs/${h}`);
          const utxos = await this.source.get(`/txs/${h}/utxos`);
          if (!tx || !utxos) throw new Error(`transaction ${h} not found on the source`);
          items.push({ tx, inputs: utxos.inputs || [], outputs: utxos.outputs || [] });
        }
        return items;
      })();
    }
    return this._txs;
  }

  async pool(poolId) {
    if (!this._pools.has(poolId)) this._pools.set(poolId, this.source.get(`/pools/${poolId}`));
    return this._pools.get(poolId);
  }

  async delegationItems() {
    if (!this._dels) {
      this._dels = (async () => {
        const out = [];
        for (const { tx } of await this.txItems()) {
          if (!tx.delegation_count) continue;
          const certs = (await this.source.get(`/txs/${tx.hash}/delegations`)) || [];
          const delegations = [];
          for (const c of certs) delegations.push({ ...c, pool: (await this.pool(c.pool_id)) ?? null });
          if (delegations.length) out.push({ tx, delegations });
        }
        return out;
      })();
    }
    return this._dels;
  }
}

/**
 * Payload for one webhook on one block, or null when nothing matches.
 * `prevEpoch` is the epoch of the previous block this webhook saw (for epoch switches).
 */
export async function payloadFor(webhook, ctx, prevEpoch) {
  const conds = webhook.conditions || [];
  const { block } = ctx;
  switch (webhook.type) {
    case 'block':
      return matches('block', block, conds) ? block : null;
    case 'transaction': {
      const items = (await ctx.txItems()).filter((it) => matches('transaction', it, conds));
      return items.length ? items : null;
    }
    case 'delegation': {
      const out = [];
      for (const it of await ctx.delegationItems()) {
        const delegations = it.delegations.filter((d) => matches('delegation', { ...d, tx: it.tx }, conds));
        if (delegations.length) out.push({ tx: it.tx, delegations });
      }
      return out.length ? out : null;
    }
    case 'epoch': {
      if (prevEpoch == null || block.epoch <= prevEpoch) return null;
      const prev = await ctx.source.get(`/epochs/${block.epoch - 1}`);
      const cur = await ctx.source.get(`/epochs/${block.epoch}`);
      const payload = {
        previous_epoch: prev,
        current_epoch: cur ? { epoch: cur.epoch, start_time: cur.start_time, end_time: cur.end_time }
          : { epoch: block.epoch, start_time: null, end_time: null },
      };
      return matches('epoch', payload, conds) ? payload : null;
    }
    default:
      throw new Error(`unknown webhook type ${webhook.type}`);
  }
}

/** Stable id: the same webhook, type and block always give the same id, so receivers can deduplicate. */
export function eventId(webhookId, type, blockHash) {
  const h = createHash('sha256').update(`${webhookId}|${type}|${blockHash}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function envelope(webhook, type, blockHash, payload, now = Date.now()) {
  return {
    id: eventId(webhook.id, type, blockHash),
    webhook_id: webhook.id,
    created: Math.floor(now / 1000),
    api_version: 1,
    type,
    payload,
  };
}
