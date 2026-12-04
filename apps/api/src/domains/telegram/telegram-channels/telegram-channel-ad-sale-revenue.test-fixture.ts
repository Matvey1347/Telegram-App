import { Prisma } from '@prisma/client';

export function linkedChannelPayment(input: {
  id: string;
  amount: number;
  currency: string;
  amountInPrimaryCurrency: number;
  recognitionAt: Date;
  paidAt?: Date;
}) {
  const amount = new Prisma.Decimal(input.amount);
  const paidAt = input.paidAt ?? new Date('2026-09-01T12:00:00Z');
  return {
    id: input.id,
    workspaceId: 'workspace-1',
    telegramAdSaleId: 'sale-1',
    accountId: 'account-1',
    status: 'ACTIVE',
    sale: {
      id: 'sale-1',
      workspaceId: 'workspace-1',
      settlementCurrency: input.currency,
    },
    account: {
      id: 'account-1',
      workspaceId: 'workspace-1',
      currency: input.currency,
    },
    paidAt,
    amount,
    currency: input.currency,
    allocations: [
      {
        id: `allocation-${input.id}`,
        workspaceId: 'workspace-1',
        amount,
        currency: input.currency,
        placement: {
          id: `placement-${input.id}`,
          workspaceId: 'workspace-1',
          telegramAdSaleId: 'sale-1',
          telegramChannelId: 'channel-1',
          currency: input.currency,
          telegramChannel: { id: 'channel-1', workspaceId: 'workspace-1' },
          scheduledAt: input.recognitionAt,
          publishedAt: null,
          status: 'SCHEDULED',
        },
      },
    ],
    transaction: {
      id: `transaction-${input.id}`,
      workspaceId: 'workspace-1',
      accountId: 'account-1',
      type: 'income',
      date: paidAt,
      amount,
      currency: input.currency,
      amountInPrimaryCurrency: new Prisma.Decimal(
        input.amountInPrimaryCurrency,
      ),
    },
  };
}
