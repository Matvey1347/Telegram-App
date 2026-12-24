import {
  WORKSPACE_PERMISSION_KEYS,
  WORKSPACE_ROLE_PRESETS,
  workspacePermission,
} from '@telegram-system/shared';

const preset = (id: string) =>
  WORKSPACE_ROLE_PRESETS.find((item) => item.id === id)!;

describe('workspace role presets', () => {
  it('only reference registered permission keys', () => {
    for (const item of WORKSPACE_ROLE_PRESETS) {
      for (const key of item.permissionKeys) {
        expect(WORKSPACE_PERMISSION_KEYS.has(key)).toBe(true);
      }
    }
  });

  it('investor holds read-only permissions on numbers and charts', () => {
    const keys = preset('investor').permissionKeys;
    expect(keys).toEqual(expect.arrayContaining(['dashboard.view', 'finance.view']));
    for (const key of keys) {
      expect(['view', 'viewOwn', 'viewAny']).toContain(
        workspacePermission(key)!.capability,
      );
    }
  });

  it('seller sells ads but cannot touch finance, members or posts', () => {
    const keys = preset('seller').permissionKeys;
    expect(keys).toEqual(expect.arrayContaining(['adSales.sales.create']));
    expect(keys.some((k) => k.startsWith('finance.'))).toBe(false);
    expect(keys.some((k) => k.startsWith('members.'))).toBe(false);
    expect(keys.some((k) => k.startsWith('posts.'))).toBe(false);
  });

  it('content manager covers content only', () => {
    const keys = preset('contentManager').permissionKeys;
    expect(keys).toEqual(expect.arrayContaining(['posts.create']));
    expect(keys.some((k) => k.startsWith('finance.'))).toBe(false);
    expect(keys.some((k) => k.startsWith('adSales.'))).toBe(false);
  });
});
