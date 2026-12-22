import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');

// A plain @@index with the same ordered columns as a @@unique or @@id of the
// same model only costs write time and space.
export function duplicateIndexes(source) {
  const found = [];
  for (const [, model, body] of source.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const keys = new Map();
    for (const [, kind, cols] of body.matchAll(/@@(index|unique|id)\(\[([^\]]*)\]/g)) {
      const key = cols.split(',').map((c) => c.trim()).join(',');
      keys.set(key, [...(keys.get(key) ?? []), kind]);
    }
    for (const [key, kinds] of keys) {
      if (kinds.includes('index') && kinds.length > 1) found.push(`${model}(${key})`);
    }
  }
  return found;
}

test('schema.prisma has no index duplicating a unique key', () => {
  assert.deepEqual(duplicateIndexes(schema), []);
});

test('the detector rejects a duplicate', () => {
  const sample = 'model A {\n  @@unique([a, b], map: "x")\n  @@index([a, b], map: "y")\n}\n';
  assert.deepEqual(duplicateIndexes(sample), ['A(a,b)']);
});
