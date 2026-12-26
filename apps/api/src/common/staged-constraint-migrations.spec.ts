import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../prisma/migrations');
// Prisma runs one migration file as one transaction.
const since = '20261224';
// Written to all the time, so a scan under an exclusive lock is felt.
const busy = 'TelegramAdSalePlacement';

describe('staged constraints', () => {
  it('validates a NOT VALID constraint in a later migration, not in the same transaction', () => {
    const together = readdirSync(root)
      .filter((name) => name >= since && !name.endsWith('.toml'))
      .filter((name) => {
        const sql = readFileSync(join(root, name, 'migration.sql'), 'utf8')
          .split('\n')
          .filter((line) => !line.startsWith('--'))
          .join('\n');
        return (
          new RegExp(`"${busy}"[^;]*NOT VALID`).test(sql) &&
          new RegExp(`"${busy}" VALIDATE CONSTRAINT`).test(sql)
        );
      });
    expect(together).toEqual([]);
  });
});
