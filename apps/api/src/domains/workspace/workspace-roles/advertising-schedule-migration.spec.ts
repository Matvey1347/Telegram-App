import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  accessibleWorkspaceFeatureIds,
  canWriteInWorkspace,
  effectiveWorkspacePermissionKeys,
  WORKSPACE_PERMISSION_REGISTRY,
} from '@telegram-system/shared';

describe('advertising.schedule on existing DENYLIST roles', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'prisma/migrations/20261229110000_deny_advertising_schedule_on_denylist_roles/migration.sql',
    ),
    'utf8',
  );
  const denied = /'wrp_' \|\| MD5\(r\."id" \|\| ':([^']+)'\)/.exec(sql)![1];

  it('denies the new right to every one of them but the owner', () => {
    expect(denied).toBe('advertising.schedule');
    expect(sql).toContain(`  '${denied}',\n  'DENY'::`);
    expect(sql).toContain(`r."mode" = 'DENYLIST'`);
    expect(sql).toContain(`r."systemKey" IS DISTINCT FROM 'OWNER'`);
  });

  it('keeps a view-only role without advertising read-only and out of that section', () => {
    // What such a role denied before the new right existed.
    const before = WORKSPACE_PERMISSION_REGISTRY.filter(
      (item) =>
        item.id !== 'advertising.schedule' &&
        (item.featureId === 'advertising' ||
          !item.capability.startsWith('view')),
    ).map((item) => item.id);
    const access = {
      isOwner: false,
      permissionKeys: effectiveWorkspacePermissionKeys({
        mode: 'DENYLIST',
        permissionKeys: [...before, denied],
      }),
    };
    expect(canWriteInWorkspace(access)).toBe(false);
    expect(accessibleWorkspaceFeatureIds(access)).not.toContain('advertising');
  });
});
