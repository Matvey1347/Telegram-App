import type { Prisma } from '@prisma/client';
import type { TelegramMixedChannelImportOperation } from '@telegram-system/shared';
import {
  PRIVATE_CHANNEL_IMPORT_OPEN,
  privateChannelImportStatus,
  privateChannelImportStatusSelect,
} from './telegram-private-channel-import-store';
import {
  PUBLIC_CHANNEL_IMPORT_ACTIVE,
  publicChannelImportStatus,
  publicChannelImportStatusSelect,
} from './telegram-public-channel-import-store';

export type MixedChannelImportScope = {
  workspaceId: string;
  actorUserId: string;
};
export const mixedChannelImportSelect = {
  id: true,
  workspaceId: true,
  actorUserId: true,
  inputHash: true,
  total: true,
  createdAt: true,
  updatedAt: true,
  publicImports: {
    select: {
      ...publicChannelImportStatusSelect,
      workspaceId: true,
      actorUserId: true,
    },
  },
  privateImports: {
    select: {
      ...privateChannelImportStatusSelect,
      workspaceId: true,
      actorUserId: true,
      mixedIndex: true,
    },
    orderBy: { mixedIndex: 'asc' },
  },
} as const satisfies Prisma.TelegramMixedChannelImportOperationSelect;
type MixedRow = Prisma.TelegramMixedChannelImportOperationGetPayload<{
  select: typeof mixedChannelImportSelect;
}>;
export const activeMixedImportChildren = {
  OR: [
    {
      publicImports: {
        some: { status: { in: [...PUBLIC_CHANNEL_IMPORT_ACTIVE] } },
      },
    },
    {
      privateImports: {
        some: { status: { in: [...PRIVATE_CHANNEL_IMPORT_OPEN] } },
      },
    },
  ],
} satisfies Prisma.TelegramMixedChannelImportOperationWhereInput;

export function mixedChannelImportStatus(
  row: MixedRow,
): TelegramMixedChannelImportOperation {
  const scoped = (child: MixedChannelImportScope) =>
    child.workspaceId === row.workspaceId &&
    child.actorUserId === row.actorUserId;
  const publicRow = row.publicImports.find(scoped);
  const publicImport = publicRow
    ? publicChannelImportStatus(publicRow)
    : undefined;
  const privateImports = row.privateImports.filter(scoped).map((child) => ({
    ...privateChannelImportStatus(child),
    index: child.mixedIndex ?? 0,
  }));
  const privateOpen = privateImports.filter((child) =>
    (PRIVATE_CHANNEL_IMPORT_OPEN as readonly string[]).includes(child.status),
  );
  const publicActive = Boolean(
    publicImport &&
    (PUBLIC_CHANNEL_IMPORT_ACTIVE as readonly string[]).includes(
      publicImport.status,
    ),
  );
  const completed =
    (publicImport?.completed ?? 0) +
    privateImports.filter(
      (child) => child.status === 'SUCCESS' || child.status === 'FAILED',
    ).length;
  const imported = Boolean(
    publicImport?.items.some((item) => item.status === 'IMPORTED') ||
    privateImports.some((item) => item.status === 'SUCCESS'),
  );
  const successful =
    (!publicImport || publicImport.status === 'SUCCESS') &&
    privateImports.every((item) => item.status === 'SUCCESS');
  const cancelled =
    publicImport?.status === 'CANCELLED' ||
    privateImports.some((item) => item.status === 'CANCELLED');
  const failed =
    publicImport?.status === 'FAILED' ||
    privateImports.some((item) => item.status === 'FAILED');
  const currentStatus =
    publicActive || privateOpen.length
      ? completed ||
        publicImport?.status === 'RUNNING' ||
        privateOpen.some((child) => child.status !== 'PENDING')
        ? 'RUNNING'
        : 'PENDING'
      : successful && completed === row.total
        ? 'SUCCESS'
        : imported
          ? 'PARTIAL'
          : cancelled && !failed
            ? 'CANCELLED'
            : 'FAILED';
  return {
    id: row.id,
    status: currentStatus,
    total: row.total,
    completed,
    ...(publicImport && { publicImport }),
    privateImports,
    canCancel: publicActive || privateImports.some((item) => item.canCancel),
    createdAt: row.createdAt.toISOString(),
    updatedAt: new Date(
      Math.max(
        +row.updatedAt,
        ...(publicImport ? [Date.parse(publicImport.updatedAt)] : []),
        ...privateImports.map((item) => Date.parse(item.updatedAt)),
      ),
    ).toISOString(),
  };
}
