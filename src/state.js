// Cursor per webhook (last delivered height and hash, last epoch) and failed deliveries, in one JSON file.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';

export function memoryState(initial = {}) {
  const s = { cursors: {}, failed: [], ...structuredClone(initial) };
  return { data: s, save() {} };
}

export function fileState(path) {
  const data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  data.cursors ??= {};
  data.failed ??= [];
  return {
    data,
    save() {
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, JSON.stringify(data, null, 2));
      renameSync(tmp, path);
    },
  };
}
