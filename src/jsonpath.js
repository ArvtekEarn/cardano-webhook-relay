// A small JSONPath subset, like Blockfrost's condition editor (no filter/script expressions):
//   $  .name  ['name']  [n]  [*]  .*  ..name  ..*
// query(obj, path) returns every matched value.

function tokenize(path) {
  if (!path.startsWith('$')) throw new Error(`JSONPath must start with $: ${path}`);
  const toks = [];
  let i = 1;
  const ident = () => {
    const m = /^[A-Za-z0-9_\-]+|^\*/.exec(path.slice(i));
    if (!m) throw new Error(`Bad JSONPath at ${i}: ${path}`);
    i += m[0].length;
    return m[0];
  };
  while (i < path.length) {
    if (path.startsWith('..', i)) { i += 2; toks.push({ deep: true, key: path[i] === '[' ? bracket() : ident() }); }
    else if (path[i] === '.') { i += 1; toks.push({ deep: false, key: ident() }); }
    else if (path[i] === '[') toks.push({ deep: false, key: bracket() });
    else throw new Error(`Bad JSONPath at ${i}: ${path}`);
  }
  return toks;
  function bracket() {
    const end = path.indexOf(']', i);
    if (end < 0) throw new Error(`Unclosed [ in JSONPath: ${path}`);
    let inner = path.slice(i + 1, end).trim();
    i = end + 1;
    if (/^['"].*['"]$/.test(inner)) return inner.slice(1, -1);
    if (inner === '*') return '*';
    if (/^-?\d+$/.test(inner)) return Number(inner);
    if (/^[?(]/.test(inner)) throw new Error('JSONPath filter/script expressions are disabled');
    return inner;
  }
}

function children(v, key) {
  if (v === null || typeof v !== 'object') return [];
  if (key === '*') return Array.isArray(v) ? v : Object.values(v);
  if (typeof key === 'number') {
    if (!Array.isArray(v)) return [];
    const idx = key < 0 ? v.length + key : key;
    return idx in v ? [v[idx]] : [];
  }
  return Object.prototype.hasOwnProperty.call(v, key) ? [v[key]] : [];
}

function descendants(v, out = []) {
  out.push(v);
  if (v !== null && typeof v === 'object') for (const c of Array.isArray(v) ? v : Object.values(v)) descendants(c, out);
  return out;
}

export function query(obj, path) {
  let cur = [obj];
  for (const t of tokenize(path)) {
    const next = [];
    for (const v of cur) {
      const bases = t.deep ? descendants(v) : [v];
      for (const b of bases) next.push(...children(b, t.key));
    }
    cur = next;
  }
  return cur;
}

export function validate(path) { tokenize(path); return true; }
