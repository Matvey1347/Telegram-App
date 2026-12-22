import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isUsableRemoteImportIndex } from './remote-import-index.mjs';

const working = {
  indisunique: true,
  indisvalid: true,
  indisready: true,
  predicate: '("remoteImportKey" IS NOT NULL)',
};

test('accepts a valid, ready, unique partial index', () => {
  assert.equal(isUsableRemoteImportIndex(working), true);
});

test('rejects an invalid index with a matching definition', () => {
  assert.equal(isUsableRemoteImportIndex({ ...working, indisvalid: false }), false);
});

test('rejects an index that is not ready', () => {
  assert.equal(isUsableRemoteImportIndex({ ...working, indisready: false }), false);
});

test('rejects a non-unique or differently filtered index', () => {
  assert.equal(isUsableRemoteImportIndex({ ...working, indisunique: false }), false);
  assert.equal(isUsableRemoteImportIndex({ ...working, predicate: null }), false);
});
