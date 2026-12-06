import type {
  Prisma,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';

export type TelegramPostBatchLifecycleLane = 'publication' | 'maintenance';

export type ClaimedPostBatchDelivery = {
  id: string;
  batchId: string;
  workspaceId: string;
  telegramChannelId: string;
  managedPostId: string;
  scheduledAt: Date;
  deleteAfterHours: number | null;
  longTextMode: string;
  attemptCount: number;
  claimOwner: string;
  managedPost: {
    status: TelegramManagedPostStatus;
    publishedAt: Date | null;
    telegramRemoteStatus: TelegramManagedPostRemoteStatus;
    telegramMessageIds: string[];
    sendOperations?: Array<{ status: string }>;
    text: string | null;
    buttonRows: Prisma.JsonValue;
    sourceType: TelegramSourceType | null;
    lastError: string | null;
  };
};

export async function runPostBatchByChannel<
  T extends { telegramChannelId: string },
>(
  rows: T[],
  concurrency: number,
  work: (row: T) => Promise<unknown>,
  canStart: () => boolean = () => true,
) {
  const queues = [
    ...groupPostBatchRows(rows, (row) => row.telegramChannelId).values(),
  ];
  let nextQueue = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queues.length) }, async () => {
      while (nextQueue < queues.length && canStart()) {
        const queue = queues[nextQueue++];
        for (const row of queue) {
          if (!canStart()) return;
          await work(row);
        }
      }
    }),
  );
}

export function groupPostBatchRows<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  }
  return groups;
}
