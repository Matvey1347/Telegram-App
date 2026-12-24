import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { financeDebtSelect } from '@consumer-finance/api/obligations/finance-obligation-view';

export async function growFinanceReceivable(
  tx: Prisma.TransactionClient,
  input: {
    profileId: string;
    debtId: string;
    transactionId: string;
    amount: Prisma.Decimal;
    currency: string;
  },
) {
  const { profileId, debtId, transactionId, amount, currency } = input;
  const existing = await tx.financeDebt.findUnique({
    where: { profileId_id: { profileId, id: debtId } },
    select: { status: true, direction: true, currency: true, version: true },
  });
  if (!existing) throw new NotFoundException('Finance debt not found');
  if (existing.status !== 'OPEN' || existing.direction !== 'OWED_TO_ME')
    throw new ConflictException('Only open receivables can receive a share');
  if (existing.currency !== currency)
    throw new BadRequestException(
      'Shared expense currency must match the debt currency',
    );

  const updated = await tx.financeDebt
    .update({
      where: {
        profileId_id: { profileId, id: debtId },
        version: existing.version,
      },
      data: { amount: { increment: amount }, version: { increment: 1 } },
      select: financeDebtSelect,
    })
    .catch((error: unknown) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw new ConflictException('Finance debt changed concurrently');
      throw error;
    });
  await tx.financeDebtGrowth.create({
    data: {
      profileId,
      debtId,
      transactionId,
      amount,
      debtVersion: updated.version,
    },
  });
  return updated;
}
