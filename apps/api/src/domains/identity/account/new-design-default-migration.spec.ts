import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  APP_APPEARANCE_KEYS,
  isAppAppearanceKey,
} from '@telegram-system/shared';

describe('the new design becomes the default', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'prisma/migrations/20261229120000_new_design_default/migration.sql',
    ),
    'utf8',
  );

  it('moves only accounts saved on the old design and keeps their theme', () => {
    const [, prefix] =
      /SET "appearance" = '([^']+)' \|\| split_part\("appearance", '\.', 2\)/.exec(
        sql,
      )!;
    const [, pattern] = /WHERE "appearance" LIKE '([^%']+)%'/.exec(sql)!;
    const moved = APP_APPEARANCE_KEYS.filter((key) => key.startsWith(pattern));
    expect(moved).toHaveLength(3);
    for (const key of moved) {
      const next = prefix + key.split('.')[1];
      expect(next).toBe(key.replace('classic', 'v2'));
      expect(isAppAppearanceKey(next)).toBe(true);
    }
  });
});
