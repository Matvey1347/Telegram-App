import { ConflictException } from '@nestjs/common';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';

function serviceWith(post: Record<string, unknown>, cancellation?: unknown) {
  const prisma = {
    telegramManagedPost: { findFirst: jest.fn().mockResolvedValue(post) },
    $transaction: jest.fn(),
  };
  const support = { workspace: jest.fn().mockResolvedValue('ws-1') };
  const service = new TelegramManagedPostMoveService(
    prisma as never,
    {} as never,
    support as never,
    {} as never,
    {} as never,
    {} as never,
    (cancellation ?? {}) as never,
    {} as never,
  );
  return { service, prisma };
}

describe('deleteManagedPost onlyUnpublished', () => {
  it.each([
    ['published', { status: 'PUBLISHED', telegramMessageIds: ['5'] }],
    ['being sent', { status: 'PUBLISHING', telegramMessageIds: [] }],
    ['with Telegram ids', { status: 'SCHEDULED', telegramMessageIds: ['5'] }],
  ])('refuses a post that is %s and keeps the row', async (_name, fields) => {
    const { service, prisma } = serviceWith({
      id: 'p1',
      telegramRemoteStatus: 'NONE',
      ...fields,
    });
    await expect(
      service.deleteManagedPost('u1', 'c1', 'p1', { onlyUnpublished: true }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

it('returns a conflict and keeps the post when Telegram cancellation is unconfirmed', async () => {
  const { service, prisma } = serviceWith(
    { id: 'p1', status: 'SCHEDULED', telegramMessageIds: [] },
    { cancelScheduledManagedPost: jest.fn().mockRejectedValue(new Error('unverified')) },
  );
  await expect(service.deleteManagedPost('u1', 'c1', 'p1')).rejects.toBeInstanceOf(ConflictException);
  expect(prisma.$transaction).not.toHaveBeenCalled();
});
