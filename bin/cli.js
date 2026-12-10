#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { loadConfig, resolveEnv } from '../src/config.js';
import { createSource } from '../src/source.js';
import { createRelay } from '../src/relay.js';
import { fileState } from '../src/state.js';
import { listPins, downloadPins, pinRemote, BLOCKFROST_IPFS } from '../src/ipfs.js';

const HELP = `cardano-webhook-relay: Blockfrost Secure Webhooks, self-hosted, on any Blockfrost-compatible API.

  cardano-webhook-relay run    --config relay.json     poll forever, deliver events
  cardano-webhook-relay once   --config relay.json     one pass, then exit (for cron)
  cardano-webhook-relay replay --config relay.json     resend failed deliveries
  cardano-webhook-relay check  --config relay.json     validate config, show the source's tip

IPFS (Blockfrost IPFS closes 30 Dec 2026). Your Blockfrost IPFS project id in BLOCKFROST_IPFS_PROJECT_ID:
  cardano-webhook-relay pins list     [--out pins.json]
  cardano-webhook-relay pins download --dir ./ipfs-backup
  cardano-webhook-relay pins copy     --psa https://api.filebase.io/v1/ipfs --token env:FILEBASE_TOKEN
`;

const log = (m) => console.log(`${new Date().toISOString()} ${m}`);

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string', short: 'c' }, out: { type: 'string' }, dir: { type: 'string' },
      psa: { type: 'string' }, token: { type: 'string' }, all: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, sub] = positionals;
  if (!cmd || values.help) { console.log(HELP); return; }

  if (cmd === 'pins') {
    const projectId = resolveEnv('env:BLOCKFROST_IPFS_PROJECT_ID');
    const src = createSource({ baseUrl: process.env.BLOCKFROST_IPFS_URL || BLOCKFROST_IPFS, projectId, rps: 8 });
    const pins = await listPins(src, { includeAll: values.all });
    log(`${pins.length} pins`);
    if (sub === 'list') {
      if (values.out) writeFileSync(values.out, JSON.stringify(pins, null, 2)); else console.log(JSON.stringify(pins, null, 2));
    } else if (sub === 'download') {
      if (!values.dir) throw new Error('--dir is required');
      const r = await downloadPins(pins, { projectId, dir: values.dir, log });
      log(`${r.filter((x) => x.ok).length}/${r.length} saved in ${values.dir}`);
      if (r.some((x) => !x.ok)) process.exitCode = 1;
    } else if (sub === 'copy') {
      if (!values.psa || !values.token) throw new Error('--psa and --token are required');
      const r = await pinRemote(pins, { psaUrl: values.psa, token: resolveEnv(values.token), log });
      log(`${r.filter((x) => x.ok).length}/${r.length} pin requests accepted`);
      if (r.some((x) => !x.ok)) process.exitCode = 1;
    } else throw new Error(`unknown pins command ${sub}`);
    return;
  }

  if (!values.config) throw new Error('--config is required');
  const config = loadConfig(values.config);
  const source = createSource(config.source);
  const state = fileState(config.stateFile);
  const relay = createRelay({ source, config, state, log });

  if (cmd === 'check') {
    const tip = await source.get('/blocks/latest');
    log(`config OK: ${config.webhooks.length} webhook(s); source tip ${tip?.height} (${tip?.hash})`);
  } else if (cmd === 'once') {
    const r = await relay.tick();
    log(`tip ${r.tip}, ${r.processed} block(s) processed`);
  } else if (cmd === 'replay') {
    const r = await relay.replayFailed();
    log(`${r.sent} resent, ${r.left} still failing`);
  } else if (cmd === 'run') {
    let stop = false;
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stop = true; log('stopping after this pass'); });
    while (!stop) {
      try {
        const r = await relay.tick();
        if (r.processed) log(`tip ${r.tip}, ${r.processed} block(s) processed`);
      } catch (e) { log(`error: ${e.message}`); }
      for (let i = 0; i < config.pollSeconds * 10 && !stop; i++) await new Promise((r) => setTimeout(r, 100));
    }
  } else throw new Error(`unknown command ${cmd}`);
}

main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
