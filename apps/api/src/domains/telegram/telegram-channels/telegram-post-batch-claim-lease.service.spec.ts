import { TelegramPostBatchClaimLeaseService } from './telegram-post-batch-claim-lease.service';

describe('TelegramPostBatchClaimLeaseService', () => {
  const row = {
    id: 'delivery-1',
    workspaceId: 'workspace-1',
    claimOwner: 'old-owner',
  };

  it('does not renew or run an action after DB-clock ownership is lost', async () => {
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: row.id }])
        .mockResolvedValueOnce([]),
      telegramPostBatchDelivery: { updateMany: jest.fn() },
    };
    const service = new TelegramPostBatchClaimLeaseService({
      $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
    } as never);
    const work = jest.fn();
    await expect(
      service.runWithClaims([row], 'PUBLISHING', work),
    ).resolves.toEqual({ held: false });
    expect(work).not.toHaveBeenCalled();
    expect(tx.telegramPostBatchDelivery.updateMany).not.toHaveBeenCalled();
  });

  it('renews a live publication once at PostgreSQL time for sixty seconds', async () => {
    const now = new Date('2026-12-06T10:00:00.000Z');
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: row.id }])
        .mockResolvedValueOnce([
          { now, claimExpiresAt: new Date(now.getTime() + 10_000) },
        ]),
      telegramPostBatchDelivery: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new TelegramPostBatchClaimLeaseService({
      $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
    } as never);
    expect(
      await service.runWithClaims([row], 'PUBLISHING', () =>
        Promise.resolve('effect'),
      ),
    ).toEqual({ held: true, value: 'effect' });
    expect(tx.telegramPostBatchDelivery.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.telegramPostBatchDelivery.updateMany).toHaveBeenCalledWith({
      where: { ...row, status: 'PUBLISHING' },
      data: { claimExpiresAt: new Date(now.getTime() + 60_000) },
    });
  });
});
