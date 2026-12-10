// Minimal validator for the slim Blockfrost OpenAPI schemas in fixtures/blockfrost/openapi-schemas.json
// (type, nullable, required, properties, items). Returns a list of "path: problem" strings.
import { readFileSync } from 'node:fs';

export const SCHEMAS = JSON.parse(readFileSync(new URL('./fixtures/blockfrost/openapi-schemas.json', import.meta.url), 'utf8'));

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

export function validate(value, schema, path = '$', out = []) {
  if (value === null) {
    if (!schema.nullable) out.push(`${path}: null but not nullable`);
    return out;
  }
  const t = typeOf(value);
  const want = schema.type;
  const ok = !want || want === t || (want === 'number' && t === 'integer');
  if (!ok) { out.push(`${path}: ${t}, want ${want}`); return out; }
  if (t === 'object' && schema.properties) {
    for (const r of schema.required || []) if (!(r in value)) out.push(`${path}.${r}: missing`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties[k]) validate(v, schema.properties[k], `${path}.${k}`, out);
      else out.push(`${path}.${k}: not in schema`);
    }
  }
  if (t === 'array' && schema.items) value.forEach((v, i) => validate(v, schema.items, `${path}[${i}]`, out));
  return out;
}

/** Validate a webhook payload of `type` against the API schemas it is built from. */
export function validatePayload(type, payload) {
  const S = SCHEMAS;
  const out = [];
  const utxo = S.tx_content_utxo.properties;
  if (type === 'block') validate(payload, S.block_content, '$', out);
  if (type === 'transaction') payload.forEach((it, i) => {
    if (Object.keys(it).join() !== 'tx,inputs,outputs') out.push(`$[${i}]: keys ${Object.keys(it)}`);
    validate(it.tx, S.tx_content, `$[${i}].tx`, out);
    validate(it.inputs, utxo.inputs, `$[${i}].inputs`, out);
    validate(it.outputs, utxo.outputs, `$[${i}].outputs`, out);
  });
  if (type === 'delegation') payload.forEach((it, i) => {
    if (Object.keys(it).join() !== 'tx,delegations') out.push(`$[${i}]: keys ${Object.keys(it)}`);
    validate(it.tx, S.tx_content, `$[${i}].tx`, out);
    it.delegations.forEach((d, j) => {
      const { pool, ...cert } = d;
      validate(cert, S.tx_content_delegations.items, `$[${i}].delegations[${j}]`, out);
      validate(pool, S.pool, `$[${i}].delegations[${j}].pool`, out);
    });
  });
  if (type === 'epoch') {
    if (Object.keys(payload).join() !== 'previous_epoch,current_epoch') out.push(`$: keys ${Object.keys(payload)}`);
    validate(payload.previous_epoch, S.epoch_content, '$.previous_epoch', out);
    if (Object.keys(payload.current_epoch).join() !== 'epoch,start_time,end_time') out.push('$.current_epoch: keys');
  }
  return out;
}
