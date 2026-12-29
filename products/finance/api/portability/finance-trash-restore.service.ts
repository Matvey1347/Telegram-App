import { BadRequestException, Injectable } from "@nestjs/common";
import { FinanceTransactionPurpose } from "@prisma/client";
import { PrismaService } from "@api/prisma/prisma.service";
import type {
  FinanceTrashKind,
  FinanceTrashRestorePort,
} from "@api/domains/operations/trash/finance-trash-restore.port";
import { lockFinancePreferencesAgainstImport } from "@consumer-finance/api/portability/finance-portability-settlements";

@Injectable()
export class FinanceTrashRestoreService implements FinanceTrashRestorePort {
  constructor(private readonly prisma: PrismaService) {}

  restore(
    workspaceId: string,
    kind: FinanceTrashKind,
    id: string,
    cutoff: Date,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const profile = { botIntegration: { workspaceId } };
      const archived = { id, profile, archivedAt: { gt: cutoff } };
      const deleted = { id, profile, deletedAt: { gt: cutoff } };
      const row =
        kind === "finance_bot_account"
          ? await tx.financeAccount.findFirst({
              where: archived,
              select: { profileId: true },
            })
          : kind === "finance_bot_transaction"
            ? await tx.financeTransaction.findFirst({
                where: deleted,
                select: { profileId: true },
              })
            : kind === "finance_bot_category"
              ? await tx.financeCategory.findFirst({
                  where: archived,
                  select: { profileId: true },
                })
              : await tx.financeTransfer.findFirst({
                  where: deleted,
                  select: { profileId: true },
                });
      if (!row) return { count: 0 };
      await lockFinancePreferencesAgainstImport(tx, row.profileId);
      if (kind === "finance_bot_account")
        return tx.financeAccount.updateMany({
          where: { ...archived, profileId: row.profileId },
          data: { archivedAt: null },
        });
      if (kind === "finance_bot_transaction") {
        const transaction = await tx.financeTransaction.findFirst({
          where: { ...deleted, profileId: row.profileId },
          select: { purpose: true },
        });
        if (
          transaction?.purpose ===
            FinanceTransactionPurpose.INVESTMENT_CONTRIBUTION ||
          transaction?.purpose === FinanceTransactionPurpose.INVESTMENT_RETURN
        )
          throw new BadRequestException({
            code: "FINANCE_INVESTMENT_RESTORE_UNAVAILABLE",
            message: "Investment transactions cannot be restored from Trash.",
          });
        return tx.financeTransaction.updateMany({
          where: {
            ...deleted,
            profileId: row.profileId,
            purpose: {
              notIn: [
                FinanceTransactionPurpose.INVESTMENT_CONTRIBUTION,
                FinanceTransactionPurpose.INVESTMENT_RETURN,
              ],
            },
          },
          data: { deletedAt: null },
        });
      }
      if (kind === "finance_bot_category")
        return tx.financeCategory.updateMany({
          where: { ...archived, profileId: row.profileId },
          data: { archivedAt: null },
        });
      return tx.financeTransfer.updateMany({
        where: { ...deleted, profileId: row.profileId },
        data: { deletedAt: null },
      });
    });
  }
}
