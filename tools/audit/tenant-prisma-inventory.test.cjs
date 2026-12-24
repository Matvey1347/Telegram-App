const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('CLI finds scoped, unique, composite, alias and uncertain queries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-inventory-'));
  try {
    const schema = path.join(dir, 'schema.prisma');
    const source = path.join(dir, 'fixture.ts');
    fs.writeFileSync(schema, `model Account {
  id String @id
  workspaceId String
  externalId String @unique
  @@unique([workspaceId, externalId])
}
model Settings {
  id String @id
}`);
    fs.writeFileSync(source, `
      const model = tx.account;
      tx.account.findUnique({ where: { id: key } });
      tx.account.update({ where: { id: key, workspaceId: workspace } });
      model.findMany({ where: { OR: [{ profileId: profile }, { id: key }] } });
      tx.account.findUnique({ where: { workspaceId_externalId: { workspaceId: workspace, externalId: key } } });
      tx.account.delete({ where: { externalId: key } });
      tx.account.deleteMany({ where });
      tx.account.update({ where: { id: key, ...where } });
      tx.settings.findUnique({ where: { id: key } });
    `);
    const output = execFileSync(process.execPath, [path.join(__dirname, 'tenant-prisma-inventory.cjs'), '--schema', schema, '--source', dir], { encoding: 'utf8' });
    const rows = output.trim().split('\n').map(JSON.parse);
    assert.equal(rows.length, 8);
    assert.deepEqual(rows.map((row) => row.classification), [
      'suspicious-unscoped-unique', 'tenant-key-present-review-logic',
      'tenant-key-present-review-logic', 'tenant-key-present-review-logic',
      'suspicious-unscoped-unique', 'unknown-where', 'suspicious-unscoped-unique',
      'model-without-direct-tenant-field',
    ]);
    assert.equal(rows[2].model, 'Account');
    assert.equal(rows[5].whereUnresolved, true);
    assert.equal(rows[6].whereUnresolved, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
