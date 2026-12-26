/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers return any */
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';

it('does not schedule a group post whose target is a draft', async () => {
  const post = {
    id: 'source',
    title: 'Source',
    status: 'DRAFT',
    text: '[target](tg-post:target)',
  };
  const publishManagedPost = jest
    .fn()
    .mockResolvedValue({ ...post, status: 'SCHEDULED' });
  const prisma = {
    postGroup: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ telegramChannelId: 'channel', posts: [post] }),
    },
    telegramManagedPost: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'target', title: 'Target draft', status: 'DRAFT' },
        ]),
    },
    $transaction: (run: (tx: object) => unknown) => Promise.resolve(run({})),
  };
  const service = new TelegramManagedPostGroupBulkService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { normalizePostGroupNumbering: jest.fn() } as never,
    { publishManagedPost } as never,
  );
  const result = await service.schedulePostGroupSequence('user', 'group', {
    startDate: '2099-01-01',
    time: '12:00',
    intervalDays: 1,
  });
  expect(result.results[0]).toMatchObject({
    success: false,
    newStatus: 'DRAFT',
    error: expect.stringContaining('Target draft'),
  });
  expect(publishManagedPost).not.toHaveBeenCalled();
});

it('keeps a group target in schedule while another scheduled post links to it', async () => {
  const post = { id: 'target', title: 'Target', status: 'SCHEDULED' };
  const cancel = jest.fn();
  const prisma = {
    postGroup: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ telegramChannelId: 'channel', posts: [post] }),
    },
    telegramManagedPost: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'source', title: 'Source', text: '[target](tg-post:target)' },
        ]),
    },
    $transaction: (run: (tx: object) => unknown) => Promise.resolve(run({})),
  };
  const service = new TelegramManagedPostGroupBulkService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { normalizePostGroupNumbering: jest.fn() } as never,
    { cancelScheduledManagedPost: cancel } as never,
  );
  const result = await service.resetPostGroupToDrafts('user', 'group');
  expect(result.results[0]).toMatchObject({
    success: false,
    error: expect.stringContaining('Source'),
  });
  expect(cancel).not.toHaveBeenCalled();
});
