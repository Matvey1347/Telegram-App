import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { errorSummary } = createRequire(import.meta.url)('./lib/error-summary.cjs');

test('request credentials never reach the summary, in the head or in the tail', () => {
  const log = (name) => [
    `apiRequestContext.post: connect ECONNREFUSED`,
    'Call log:',
    `\u001b[2m  - → POST http://localhost:4000/telegram/drafts?token=${name}-query&page=2\u001b[22m`,
    '  -   user-agent: Playwright/1.60',
    `  -   cookie: session=${name}-cookie; other=${name}-second`,
    `  -   Authorization: Bearer ${name}-bearer`,
    `  -   x-csrf-token: ${name}-csrf`,
    `  - postgresql://user:${name}-pass@localhost:5432/e2e_x`,
    `  - {"token":"${name}-json","title":"kept"}`,
  ].join('\n');
  const summary = errorSummary(new Error(log('headleak') + '\n' + 'x'.repeat(3000) + '\n' + log('tailleak')));
  assert.doesNotMatch(summary, /(head|tail)leak/);
  assert.match(summary, /page=2/);
  assert.match(summary, /user-agent: Playwright/);
  assert.match(summary, /"title":"kept"/);
});

test('a credential cut by the shortening is removed as well', () => {
  for (let pad = 0; pad < 400; pad += 7) {
    const text = 'a'.repeat(600 + pad) + `\n  -   cookie: session=${'leak'.repeat(20)}\n` + 'b'.repeat(1900);
    assert.doesNotMatch(errorSummary(new Error(text)), /leak/);
  }
});

test('a short message is kept whole and a long one keeps its tail', () => {
  assert.equal(errorSummary(new Error('Timed out waiting for drafts')), 'Timed out waiting for drafts');
  const summary = errorSummary(new Error('start' + 'x'.repeat(5000) + 'the cause'));
  assert.match(summary, /^start/);
  assert.match(summary, /the cause$/);
  assert.ok(summary.length < 2400);
});
