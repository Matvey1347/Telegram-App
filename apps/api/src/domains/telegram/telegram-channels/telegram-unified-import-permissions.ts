import type { TelegramUnifiedImportManifest } from '@telegram-system/shared';

const ACTION_PERMISSION = {
  CREATE: 'posts.create',
  UPDATE: 'posts.editAny',
  ARCHIVE: 'posts.editAny',
  DELETE: 'posts.deleteAny',
} as const;

/** Every right the manifest needs: the same ones its rows need one by one. */
export function unifiedImportPermissions(
  manifest: TelegramUnifiedImportManifest,
): string[] {
  const rows = [
    ...(manifest.groups ?? []),
    ...(manifest.hypotheses ?? []),
    ...(manifest.posts ?? []),
  ];
  const required = new Set<string>(
    rows.map((row) => ACTION_PERMISSION[row.action]),
  );
  if (Object.values(manifest.delete ?? {}).some((targets) => targets?.length))
    required.add('posts.deleteAny');
  for (const { action } of manifest.schedule ?? [])
    // Taking a post off the schedule returns it to a draft, as `return-to-draft` does.
    required.add(action === 'UNSCHEDULE' ? 'posts.editAny' : 'posts.schedule');
  // Nothing to apply is still not an action for a member who only reads.
  if (!required.size) required.add('posts.editAny');
  return [...required];
}
