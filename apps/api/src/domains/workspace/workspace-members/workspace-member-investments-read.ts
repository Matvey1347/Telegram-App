import { PrismaService } from '../../../prisma/prisma.service';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueDatedMoney } from '../../../common/value-dated-money';
import { WorkspaceService } from '../../../common/workspace.service';
import { withTransactionIconPresentation } from '../../finance/transactions/transaction-presentation';
import { isSystemDescription } from '../../finance/transactions/system-description';

const iconSelect = {
  id: true,
  type: true,
  name: true,
  emoji: true,
  imageUrl: true,
};

/** Compact Finance-shaped read model used by the member investment modal. */
export async function findWorkspaceMemberInvestmentTransactions(
  prisma: PrismaService,
  workspaceId: string,
  memberId: string,
  display?: { currency: string; conversion: CurrencyConversionService },
) {
  const rows = await prisma.transaction.findMany({
    where: {
      workspaceId,
      memberId,
      deletedAt: null,
      type: 'income',
      categoryRef: { key: 'investment' },
    },
    include: {
      account: { include: { icon: { select: iconSelect } } },
      categoryRef: { include: { icon: { select: iconSelect } } },
      member: WorkspaceService.assignedMemberInclude,
      icon: { select: iconSelect },
      investment: true,
    },
    orderBy: { date: 'desc' },
  });
  // Only investment rows are read here, so the promotion and settlement links never apply.
  const presented = rows.map((row) => ({
    ...withTransactionIconPresentation(row),
    systemDescription: isSystemDescription({
      ...row,
      mutualPromotionParticipant: null,
      memberCompensationSettlement: null,
    }),
  }));
  if (!display) return presented;
  const amounts = await valueDatedMoney(
    display.conversion,
    workspaceId,
    display.currency,
    rows.map(({ id, amount, currency, date }) => ({ id, amount: amount.toString(), currency, date })),
  );
  return presented.map((row) => ({
    ...row,
    displayAmount: amounts.get(row.id),
  }));
}
