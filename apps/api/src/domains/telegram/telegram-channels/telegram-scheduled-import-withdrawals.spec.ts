import { withdrawnScheduledMessageIds } from './telegram-scheduled-import-withdrawals';

it('matches a stale observation from another sender only for the exact withdrawn channel, ID and date', async () => {
  const date = '2026-01-01T10:00:00.000Z';
  const evidence = {
    operation: 'expired-native-duplicate',
    outcome: 'FINALIZED',
    operatorWithdrawal: {
      telegramChatId: '123',
      telegramUserId: '11',
      original: [{ id: '101', date }],
    },
  };
  const findMany = jest.fn().mockResolvedValue([{ evidence }]);
  const scope = {
    workspaceId: 'workspace',
    channelId: 'channel',
    telegramChatId: '123',
    telegramUserId: '22',
  };
  const prisma = { telegramManagedPostLegacyWithdrawal: { findMany } } as never;

  await expect(
    withdrawnScheduledMessageIds(prisma, [{ id: '101', date }] as never, scope),
  ).resolves.toEqual(new Set(['101']));
  await expect(
    withdrawnScheduledMessageIds(
      prisma,
      [{ id: '101', date: '2026-01-02T10:00:00.000Z' }] as never,
      scope,
    ),
  ).resolves.toEqual(new Set());
  expect(findMany).toHaveBeenLastCalledWith({
    where: {
      channelId: 'channel',
      channel: { workspaceId: 'workspace' },
      AND: [
        {
          evidence: {
            path: ['operatorWithdrawal', 'telegramChatId'],
            equals: '123',
          },
        },
        {
          OR: [
            {
              evidence: {
                path: ['operatorWithdrawal', 'telegramUserId'],
                equals: '22',
              },
            },
            {
              evidence: {
                path: ['operation'],
                equals: 'expired-native-duplicate',
              },
            },
            {
              evidence: {
                path: ['operation'],
                equals: 'missing-native-duplicate',
              },
            },
          ],
        },
      ],
    },
    select: { evidence: true },
  });
});
