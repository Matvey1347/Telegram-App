type Lease = { lockKey: string; ownerId: string; expiresAt: Date };

/** Rows `PublishingInviteReaders` reads: no work ahead unless `upcoming` finds a post. */
export function publishingDb(
  upcoming: jest.Mock = jest.fn().mockResolvedValue(null),
) {
  const leases = new Map<string, Lease>();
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
        where: { lockKey: string; expiresAt?: { gt: Date } };
      }) => {
        const row = leases.get(where.lockKey);
        return row && (!where.expiresAt || row.expiresAt > where.expiresAt.gt)
          ? { ...row }
          : null;
      },
      findUnique: jest.fn(
        async ({ where }: { where: { lockKey: string } }) =>
          leases.get(where.lockKey) ?? null,
      ),
      upsert: jest.fn(async ({ create }: { create: Lease }) =>
        leases.set(create.lockKey, create),
      ),
      createMany: async ({ data: [row] }: { data: [Lease] }) => {
        if (leases.has(row.lockKey)) return { count: 0 };
        leases.set(row.lockKey, row);
        return { count: 1 };
      },
      updateMany: async ({ where, data }: { where: Lease; data: Lease }) => {
        const row = leases.get(where.lockKey);
        if (row?.ownerId !== where.ownerId) return { count: 0 };
        leases.set(where.lockKey, { ...row, ...data });
        return { count: 1 };
      },
    },
  };
}
