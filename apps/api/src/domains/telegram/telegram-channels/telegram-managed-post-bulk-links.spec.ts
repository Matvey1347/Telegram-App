/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers return any */
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';

it('reports a draft link target as a failed batch item without scheduling', async () => {
  const post = {
    id: 'source',
    title: 'Source',
    status: 'DRAFT',
    text: '[target](tg-post:target)',
    origin: 'SYSTEM',
  };
  const findMany = jest
    .fn()
    .mockResolvedValueOnce([post])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      { id: 'target', title: 'Target draft', status: 'DRAFT' },
    ]);
  const publishManagedPost = jest
    .fn()
    .mockResolvedValue({ ...post, status: 'SCHEDULED' });
  const service = new TelegramManagedPostBulkService(
    { telegramManagedPost: { findMany } } as never,
    { info: jest.fn() } as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    {} as never,
    { findOne: () => Promise.resolve({}) } as never,
    {} as never,
    { publishManagedPost } as never,
  );
  const result = await service.scheduleManagedPostsBatch('user', 'channel', {
    items: [
      {
        postId: 'source',
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    ],
  });
  expect(result.results[0]).toMatchObject({
    success: false,
    newStatus: 'DRAFT',
    error: expect.stringContaining('Target draft'),
  });
  expect(publishManagedPost).not.toHaveBeenCalled();
});
