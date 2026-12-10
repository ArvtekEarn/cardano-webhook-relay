# cardano-webhook-relay

**Blockfrost Secure Webhooks, self-hosted.** Blockfrost closes Cardano mainnet on **31 January 2027** (Preview 15 Dec,
Preprod and IPFS 30 Dec 2026). Its recommended successor, Demeter, serves a Blockfrost-compatible API but **no webhooks
and no IPFS** ([Blockfrost](https://blog.blockfrost.io/blockfrost-is-shutting-down/),
[Demeter docs](https://demeter.run/docs/blockfrost)). This relay gives you the webhooks back:

- **Same events:** `transaction`, `block`, `epoch`, `delegation`, with Blockfrost's envelope
  (`id`, `webhook_id`, `created`, `api_version`, `type`, `payload`) and payload shapes.
- **Same signature:** `Blockfrost-Signature: t=…,v1=…` (HMAC-SHA256). Your receiver keeps calling
  `verifyWebhookSignature` (blockfrost-js), `verify_webhook_signature` (blockfrost-python) or the Go SDK; tested
  against the real JS and Python SDKs.
- **Checked against real Blockfrost events:** captured transaction, delegation, epoch and block webhooks (from the
  Blockfrost SDKs' own test fixtures) are rebuilt byte for byte, and a real Blockfrost signature is reproduced
  (`test/blockfrost-fixtures.test.js`).
- **Same trigger conditions:** recipient / sender (address or stake address), policy id, asset, fingerprint,
  quantity; block pool id / tx count / size / height / fees / output; epoch number; delegation pool id; or any
  JSONPath (`$.tx.asset_mint_or_burn_count > 0`). Up to 5, all must match.
- **Same delivery rules:** confirmations per webhook, 3 attempts on the same status codes, deterministic ids
  (deduplicate on `id`), rollbacks re-emitted.
- **Any Blockfrost-compatible source:** a Demeter port (free tier: 5 req/s), your own blockfrost-backend-ryo or
  Dolos. Requests are paced (Demeter's 429s have no Retry-After).
- **Zero dependencies**, Node 20+, one JSON config, one state file. Docker image included.

Plus `pins`: list, download or copy your **Blockfrost IPFS** pins to any IPFS Pinning Service API provider before
30 December.

## Move a webhook in 10 minutes

1. Get a Blockfrost-compatible endpoint: a Demeter "Blockfrost" port for your network (or your own RYO/Dolos).
2. From your Blockfrost dashboard, copy per webhook: **Webhook ID**, **URL**, **auth token**, **confirmations**,
   **conditions**. Keep the same ID and token: `webhook_id` and signatures stay what your receiver expects.
3. Write `relay.json` (see `examples/relay.json`). Secrets as `env:NAME`.
4. Avoid a gap: set `"startHeight"` on each webhook to the block after the last event your receiver got.
   Without it the relay starts at the current tip.
5. Run it:
   ```sh
   export DEMETER_KEY=... BLOCKFROST_WEBHOOK_TOKEN=...
   npx cardano-webhook-relay check --config relay.json
   npx cardano-webhook-relay run --config relay.json
   ```
   or `docker run -v $PWD:/data -e DEMETER_KEY -e BLOCKFROST_WEBHOOK_TOKEN cardano-webhook-relay`.
6. Switch at a known height: note the last block Blockfrost delivered, set `startHeight` to the next one, start the
   relay, disable the webhook in Blockfrost. If you run both for a while, they send different `id`s for the same event:
   deduplicate on the block or transaction hash in `payload` during the overlap.

`once` does a single pass (for cron), `replay` resends deliveries that failed 3 times (kept in the state file).

## IPFS pins (Blockfrost IPFS closes 30 Dec 2026)

```sh
export BLOCKFROST_IPFS_PROJECT_ID=ipfs...
npx cardano-webhook-relay pins list --out pins.json
npx cardano-webhook-relay pins download --dir ./ipfs-backup          # files, through Blockfrost's gateway
npx cardano-webhook-relay pins copy --psa https://api.filebase.io/v1/ipfs --token env:FILEBASE_TOKEN
```
`copy` asks a [Pinning Service API](https://ipfs.github.io/pinning-services-api-spec/) provider to pin the same CIDs
while Blockfrost's nodes still serve them. Do it before 30 December; keep the download as a backup.
(Provider URLs: check your provider's docs; Filebase's is the one Blockfrost recommends.)

## Differences from Blockfrost (honest)

- Polling, not push from an indexer: events arrive one poll after the block reaches its confirmations (default 20 s).
- `transaction` and `delegation` webhooks fetch every transaction of every block (2 requests per transaction). At
  mainnet's usual load this fits a 5 req/s port; busy blocks queue up and catch up.
- Event ids are deterministic UUIDs from (webhook id, type, block hash), not Blockfrost's.
- No dashboard and no auto-disable; failed deliveries go to the state file for `replay`.
- `quantity` compares output quantities of the asset or policy named in the same webhook's conditions, else lovelace.

## Licence
Apache-2.0. Not affiliated with Blockfrost, IOG or TxPipe.
