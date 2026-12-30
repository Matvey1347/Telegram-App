import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { match } from 'node:assert/strict';

const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');

test('legacy maxReadyDrafts stays available and marked deprecated', () => {
  match(schema, /\/\/\/ @deprecated[^\n]*\n\s*maxReadyDrafts\s+Int\s+@default\(100\)/);
});
