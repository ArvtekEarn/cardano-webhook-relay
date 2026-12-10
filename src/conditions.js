// Trigger conditions, like the Blockfrost dashboard: up to 5 per webhook, all must match (AND).
// A condition is { field, operator, value }. `field` is a predefined name (per event type) or a JSONPath ($...).
// If a field yields several values (arrays, several outputs...), one matching value is enough;
// for '!=' no value may equal.
import { query, validate } from './jsonpath.js';
import { addressMatches, assetFingerprint } from './cardano.js';

export const OPERATORS = ['=', '!=', '<', '<=', '>', '>='];
export const MAX_CONDITIONS = 5;

const amounts = (item, side) => (item[side] || []).flatMap((io) => io.amount || []);
const allUnits = (item) => [...amounts(item, 'inputs'), ...amounts(item, 'outputs')].map((a) => a.unit);

// Predefined fields: name -> (item, conds) => values. Aliases accept the dashboard labels.
const PREDEFINED = {
  transaction: {
    recipient: (it) => (it.outputs || []).map((o) => o.address),
    sender: (it) => (it.inputs || []).map((i) => i.address),
    policy_id: (it) => allUnits(it).filter((u) => u !== 'lovelace').map((u) => u.slice(0, 56)),
    asset: (it) => allUnits(it),
    fingerprint: (it) => allUnits(it).filter((u) => u !== 'lovelace').map(assetFingerprint),
    // Output quantities of the unit picked by an asset/policy condition on the same webhook, else lovelace.
    quantity: (it, conds) => {
      const a = conds.find((c) => normField(c.field) === 'asset');
      const p = conds.find((c) => normField(c.field) === 'policy_id');
      return amounts(it, 'outputs')
        .filter((x) => (a ? x.unit === a.value : p ? x.unit.startsWith(p.value) : x.unit === 'lovelace'))
        .map((x) => x.quantity);
    },
  },
  block: {
    pool_id: (b) => [b.slot_leader],
    tx_count: (b) => [b.tx_count],
    size: (b) => [b.size],
    height: (b) => [b.height],
    fees: (b) => [b.fees],
    output: (b) => [b.output],
  },
  epoch: { epoch: (e) => [e.current_epoch?.epoch] },
  delegation: { pool_id: (d) => [d.pool_id] },
};
const ALIASES = {
  'policy id': 'policy_id', policy: 'policy_id', 'asset hex': 'asset', unit: 'asset', 'pool id': 'pool_id',
  pool: 'pool_id', 'tx count': 'tx_count', 'total fees': 'fees', 'total output': 'output', 'epoch number': 'epoch',
};
const normField = (f) => { const k = String(f).trim().toLowerCase(); return ALIASES[k] || k; };
const ADDRESS_FIELDS = new Set(['recipient', 'sender']);

const isNum = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()));
function cmpNum(a, b) {
  const sa = String(a).trim(), sb = String(b).trim();
  if (/^-?\d+$/.test(sa) && /^-?\d+$/.test(sb)) { const x = BigInt(sa), y = BigInt(sb); return x < y ? -1 : x > y ? 1 : 0; }
  const x = Number(sa), y = Number(sb); return x < y ? -1 : x > y ? 1 : 0;
}
function equal(actual, expected, field) {
  if (ADDRESS_FIELDS.has(field)) return typeof actual === 'string' && addressMatches(actual, String(expected));
  if (isNum(actual) && isNum(expected)) return cmpNum(actual, expected) === 0;
  if (expected === null || expected === 'null') return actual === null;
  if (typeof actual === 'boolean') return String(actual) === String(expected);
  return actual === expected;
}

export function testOne(values, op, expected, field) {
  const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
  switch (op) {
    case '=': return flat.some((v) => equal(v, expected, field));
    case '!=': return !flat.some((v) => equal(v, expected, field));
    case '<': case '<=': case '>': case '>=':
      return flat.some((v) => {
        if (!isNum(v) || !isNum(expected)) return false;
        const c = cmpNum(v, expected);
        return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0;
      });
    default: throw new Error(`Unknown operator ${op}`);
  }
}

export function matches(type, item, conds = []) {
  return conds.every((c) => {
    const op = c.operator || '=';
    if (String(c.field).startsWith('$')) return testOne(query(item, c.field), op, c.value, null);
    const field = normField(c.field);
    const fn = PREDEFINED[type]?.[field];
    if (!fn) throw new Error(`Unknown field "${c.field}" for ${type} webhooks`);
    return testOne(fn(item, conds), op, c.value, field);
  });
}

export function validateConditions(type, conds = []) {
  if (!Array.isArray(conds)) throw new Error('conditions must be an array');
  if (conds.length > MAX_CONDITIONS) throw new Error(`at most ${MAX_CONDITIONS} conditions per webhook`);
  for (const c of conds) {
    if (!OPERATORS.includes(c.operator || '=')) throw new Error(`Unknown operator ${c.operator}`);
    if (String(c.field).startsWith('$')) validate(c.field);
    else if (!PREDEFINED[type]?.[normField(c.field)]) throw new Error(`Unknown field "${c.field}" for ${type} webhooks`);
  }
  return true;
}
