import type {
  TelegramDraftImportItem,
  TelegramUnifiedImportManifest,
} from '@telegram-system/shared';

export type DraftImportPost = NonNullable<
  TelegramUnifiedImportManifest['posts']
>[number] & { expectedRevision?: string; expectedHypothesisIds?: string[] };
export type DraftImportStage =
  | (DraftImportPost & { kind?: 'POST' })
  | (NonNullable<TelegramUnifiedImportManifest['groups']>[number] & {
      kind: 'GROUP';
      expectedRevision?: string;
    })
  | (NonNullable<TelegramUnifiedImportManifest['hypotheses']>[number] & {
      kind: 'HYPOTHESIS';
      expectedRevision?: string;
      expectedPostIds?: string[];
    });

export function draftImportStages(
  manifest: TelegramUnifiedImportManifest,
  revisions: ReadonlyMap<string, string>,
  hypothesisIdsByPost: ReadonlyMap<string, string[]>,
  groupRevisions: ReadonlyMap<string, string>,
  hypothesisRevisions: ReadonlyMap<string, string>,
  postIdsByHypothesis: ReadonlyMap<string, string[]>,
): DraftImportStage[] {
  return [
    ...(manifest.groups ?? []).map((row) => ({
      ...row,
      kind: 'GROUP' as const,
      ...(row.action === 'UPDATE' && {
        expectedRevision: groupRevisions.get(row.ref),
      }),
    })),
    ...(manifest.hypotheses ?? []).map((row) => ({
      ...row,
      kind: 'HYPOTHESIS' as const,
      ...(row.action !== 'CREATE' && {
        expectedRevision: hypothesisRevisions.get(row.ref),
        ...(Array.isArray(row.value?.postIds) && {
          expectedPostIds: postIdsByHypothesis.get(row.id!) ?? [],
        }),
      }),
    })),
    ...(manifest.posts ?? []).map((row) => ({
      ...row,
      kind: 'POST' as const,
      ...(row.action !== 'CREATE' && {
        expectedRevision: revisions.get(row.ref),
        ...(Array.isArray(row.hypothesisRefs) && {
          expectedHypothesisIds: hypothesisIdsByPost.get(row.id!) ?? [],
        }),
      }),
    })),
    ...(manifest.delete?.posts ?? []).map((row) => ({
      kind: 'POST' as const,
      action: 'DELETE' as const,
      id: row.id,
      imported: row.imported,
      ref: `delete:post:${row.id}`,
      expectedRevision: revisions.get(`delete:post:${row.id}`),
    })),
  ];
}

export function draftImportDependency(
  items: TelegramDraftImportItem[],
  ref: string,
  kind: 'GROUP_CREATED' | 'HYPOTHESIS_CREATED',
) {
  const item = items.find(
    (item) =>
      item.ref === ref &&
      (item.status === kind ||
        (kind === 'GROUP_CREATED' && item.status === 'GROUP_UPDATED') ||
        (kind === 'HYPOTHESIS_CREATED' &&
          item.status === 'HYPOTHESIS_UPDATED')),
  );
  return item && 'entityId' in item ? item.entityId : undefined;
}
