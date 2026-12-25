/** Rows `PublishingInviteReaders` reads: no work ahead unless `upcoming` finds a post. */
export function publishingDb(
  upcoming: jest.Mock = jest.fn().mockResolvedValue(null),
) {
  const stops = new Map<string, Date>();
  const none = { findFirst: jest.fn().mockResolvedValue(null) };
  // 'same-elsewhere' is the publisher's Telegram account in another workspace.
  const telegramUserId = (id: string) =>
    ['publisher', 'same-elsewhere'].includes(id) ? '77' : `tg-${id}`;
  return {
    telegramManagedPost: {
      findFirst: upcoming,
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramPostBatchDelivery: none,
    telegramAdSalePlacement: none,
    mutualPromotionWorkItem: none,
    telegramUserAccountIntegration: {
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({
        workspaceId: 'w',
        telegramUserId: telegramUserId(where.id),
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    scheduledTaskLease: {
      findFirst: async ({
        where,
      }: {
        where: { lockKey: string; expiresAt: { gt: Date } };
      }) =>
        (stops.get(where.lockKey) ?? new Date(0)) > where.expiresAt.gt
          ? { id: 'stop' }
          : null,
      upsert: jest.fn(
        async ({ create }: { create: { lockKey: string; expiresAt: Date } }) =>
          stops.set(create.lockKey, create.expiresAt),
      ),
    },
  };
}
