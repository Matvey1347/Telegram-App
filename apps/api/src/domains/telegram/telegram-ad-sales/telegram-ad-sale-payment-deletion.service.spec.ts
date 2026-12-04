/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- focused Prisma transaction doubles */
import { TelegramAdSalePaymentStatus } from '@prisma/client';
import { TelegramAdSalePaymentDeletionService } from './telegram-ad-sale-payment-deletion.service';

describe('TelegramAdSalePaymentDeletionService', () => {
  it('deletes the active payment and permanently deletes its linked finance transaction to prevent orphaned Trash restore', async () => {
    const paymentDelete = jest.fn();
    const transactionDelete = jest.fn();
    const placementUpdateMany = jest.fn();
    const prisma = {
      telegramAdSalePayment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'payment-1',
          workspaceId: 'workspace-1',
          telegramAdSaleId: 'sale-1',
          updatedAt: new Date('2026-08-01T10:00:00Z'),
          transactionId: 'transaction-1',
          reversalTransactionId: null,
          status: TelegramAdSalePaymentStatus.ACTIVE,
          sale: { advertiserId: 'advertiser-1' },
        }),
      },
      $transaction: jest.fn().mockImplementation((callback) =>
        callback({
          telegramAdSalePayment: { delete: paymentDelete },
          transaction: { delete: transactionDelete },
          telegramAdSalePlacement: { updateMany: placementUpdateMany },
        }),
      ),
    };
    const workspaceService = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const adSales = { recalculateAdvertiserStats: jest.fn() };
    const service = new TelegramAdSalePaymentDeletionService(
      prisma as never,
      workspaceService as never,
      adSales as never,
    );

    await expect(
      service.deleteActivePayment('user-1', 'sale-1', 'payment-1'),
    ).resolves.toEqual({
      paymentId: 'payment-1',
      transactionId: 'transaction-1',
      dealAmountCleared: false,
    });
    expect(prisma.telegramAdSalePayment.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        workspaceId: 'workspace-1',
        telegramAdSaleId: 'sale-1',
        sale: { workspaceId: 'workspace-1' },
      },
      select: expect.any(Object),
    });
    expect(paymentDelete).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        workspaceId: 'workspace-1',
        telegramAdSaleId: 'sale-1',
        updatedAt: new Date('2026-08-01T10:00:00Z'),
        status: TelegramAdSalePaymentStatus.ACTIVE,
        AND: { reversalTransactionId: null },
      },
    });
    expect(transactionDelete).toHaveBeenCalledWith({
      where: {
        id: 'transaction-1',
        workspaceId: 'workspace-1',
      },
    });
    expect(adSales.recalculateAdvertiserStats).toHaveBeenCalledWith(
      'workspace-1',
      'advertiser-1',
    );
    expect(placementUpdateMany).not.toHaveBeenCalled();
  });

  it('optionally clears the placement prices together with the payment', async () => {
    const placementUpdateMany = jest.fn();
    const prisma = {
      telegramAdSalePayment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'payment-1',
          workspaceId: 'workspace-1',
          telegramAdSaleId: 'sale-1',
          updatedAt: new Date('2026-08-01T10:00:00Z'),
          transactionId: null,
          reversalTransactionId: null,
          status: TelegramAdSalePaymentStatus.ACTIVE,
          sale: { advertiserId: null },
        }),
      },
      $transaction: jest.fn().mockImplementation((callback) =>
        callback({
          telegramAdSalePayment: {
            delete: jest.fn(),
            count: jest.fn().mockResolvedValue(0),
          },
          transaction: { delete: jest.fn() },
          telegramAdSalePlacement: { updateMany: placementUpdateMany },
        }),
      ),
    };
    const service = new TelegramAdSalePaymentDeletionService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { recalculateAdvertiserStats: jest.fn() } as never,
    );

    await expect(
      service.deleteActivePayment('user-1', 'sale-1', 'payment-1', {
        clearDealAmount: true,
      }),
    ).resolves.toEqual({
      paymentId: 'payment-1',
      transactionId: null,
      dealAmountCleared: true,
    });
    expect(placementUpdateMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', telegramAdSaleId: 'sale-1' },
      data: { agreedPrice: 0 },
    });
  });

  it('preserves voided payment and reversal audit records', async () => {
    const prisma = {
      telegramAdSalePayment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'payment-1',
          workspaceId: 'workspace-1',
          telegramAdSaleId: 'sale-1',
          updatedAt: new Date('2026-08-01T10:00:00Z'),
          transactionId: 'transaction-1',
          reversalTransactionId: 'reversal-1',
          status: TelegramAdSalePaymentStatus.VOIDED,
          sale: { advertiserId: null },
        }),
      },
      $transaction: jest.fn(),
    };
    const service = new TelegramAdSalePaymentDeletionService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );

    await expect(
      service.deleteActivePayment('user-1', 'sale-1', 'payment-1'),
    ).rejects.toThrow('reversal history must be preserved');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
