// Config file (JSON). Secrets can be written "env:NAME" so the file holds no secret.
import { readFileSync } from 'node:fs';
import { validateConditions } from './conditions.js';
import { EVENT_TYPES } from './events.js';

export function resolveEnv(v, env = process.env) {
  if (typeof v === 'string' && v.startsWith('env:')) {
    const name = v.slice(4);
    if (env[name] === undefined) throw new Error(`environment variable ${name} is not set`);
    return env[name];
  }
  return v;
}

export function normalizeConfig(raw, env = process.env) {
  const cfg = structuredClone(raw);
  if (!cfg.source?.baseUrl) throw new Error('config: source.baseUrl is required');
  cfg.source.projectId = resolveEnv(cfg.source.projectId, env);
  cfg.pollSeconds ??= 20;
  cfg.maxBlocksPerTick ??= 50;
  cfg.stateFile ??= './relay-state.json';
  if (!Array.isArray(cfg.webhooks) || cfg.webhooks.length === 0) throw new Error('config: webhooks must be a non-empty array');
  const ids = new Set();
  for (const w of cfg.webhooks) {
    if (!w.id) throw new Error('config: every webhook needs an id (keep your Blockfrost Webhook ID to keep webhook_id unchanged)');
    if (ids.has(w.id)) throw new Error(`config: duplicate webhook id ${w.id}`);
    ids.add(w.id);
    if (!/^https?:\/\//.test(w.url || '')) throw new Error(`config: webhook ${w.id} needs an http(s) url`);
    if (!EVENT_TYPES.includes(w.type)) throw new Error(`config: webhook ${w.id} type must be one of ${EVENT_TYPES.join(', ')}`);
    w.secret = resolveEnv(w.secret, env);
    if (!w.secret) throw new Error(`config: webhook ${w.id} needs a secret (your Blockfrost auth token works)`);
    w.confirmations ??= 0;
    w.enabled ??= true;
    w.conditions ??= [];
    validateConditions(w.type, w.conditions);
  }
  return cfg;
}

export function loadConfig(path, env = process.env) {
  return normalizeConfig(JSON.parse(readFileSync(path, 'utf8')), env);
}
