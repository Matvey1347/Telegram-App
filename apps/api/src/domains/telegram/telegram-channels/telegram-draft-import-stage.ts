import type {
  TelegramDraftImportItem,
  TelegramUnifiedImportManifest,
} from '@telegram-system/shared';

export type DraftImportPost = NonNullable<
  TelegramUnifiedImportManifest['posts']
>[number] & { expectedRevision?: string };
export type DraftImportStage =
  | (DraftImportPost & { kind?: 'POST' })
  | (NonNullable<TelegramUnifiedImportManifest['groups']>[number] & {
      kind: 'GROUP';
    })
  | (NonNullable<TelegramUnifiedImportManifest['hypotheses']>[number] & {
      kind: 'HYPOTHESIS';
    });

export function draftImportStages(
  manifest: TelegramUnifiedImportManifest,
  revisions: ReadonlyMap<string, string>,
): DraftImportStage[] {
  return [
    ...(manifest.groups ?? []).map((row) => ({
      ...row,
      kind: 'GROUP' as const,
    })),
    ...(manifest.hypotheses ?? []).map((row) => ({
      ...row,
      kind: 'HYPOTHESIS' as const,
    })),
    ...(manifest.posts ?? []).map((row) => ({
      ...row,
      kind: 'POST' as const,
      ...(row.action === 'UPDATE' && {
        expectedRevision: revisions.get(row.ref),
      }),
    })),
  ];
}

export function draftImportDependency(
  items: TelegramDraftImportItem[],
  ref: string,
  kind: 'GROUP_CREATED' | 'HYPOTHESIS_CREATED',
) {
  const item = items.find((item) => item.ref === ref && item.status === kind);
  return item && 'entityId' in item ? item.entityId : undefined;
}
