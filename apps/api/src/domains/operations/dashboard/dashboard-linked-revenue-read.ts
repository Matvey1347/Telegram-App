import type { PrismaService } from '../../../prisma/prisma.service';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { adSaleRecognitionReceiptSelect } from '../../telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition';
import { summarizeRecognizedReceipts } from './dashboard-ad-sale-recognition';
import { valueDashboardTransactions } from './dashboard-transaction-valuation';

const RECEIPT_BATCH_SIZE = 128;

/** All-time sums need historic receipts, not an unbounded hydrated relation
 * graph or one huge historical rate query. Keep only requested-period rates. */
export async function loadDashboardLinkedRevenue(input: {
  prisma: PrismaService;
  conversion: CurrencyConversionService;
  workspaceId: string;
  primaryCurrency: string;
  from: Date;
  through: Date;
  periodReceiptIds: ReadonlySet<string>;
  byChannel: Map<string, number>;
  includeLinkedChannelAttribution: boolean;
}) {
  const valuations = new Map<string, number>();
  let total = 0;
  let beforePeriod = 0;
  let afterId: string | undefined;
  for (;;) {
    const rows = await input.prisma.transaction.findMany({
      where: {
        workspaceId: input.workspaceId,
        deletedAt: null,
        telegramAdSalePayment: { status: 'ACTIVE' },
        ...(afterId === undefined ? {} : { id: { gt: afterId } }),
      },
      select: adSaleRecognitionReceiptSelect,
      orderBy: { id: 'asc' },
      take: RECEIPT_BATCH_SIZE,
    });
    const valued = await valueDashboardTransactions({
      transactions: rows.map((row) => ({
        ...row,
        storedAmountInPrimaryCurrency: row.amountInPrimaryCurrency,
      })),
      primaryCurrency: input.primaryCurrency,
      workspaceId: input.workspaceId,
      conversionService: input.conversion,
    });
    const page = summarizeRecognizedReceipts(
      valued,
      input.workspaceId,
      input.from,
      input.byChannel,
      input.through,
      input.includeLinkedChannelAttribution,
      input.periodReceiptIds,
    );
    total += page.total;
    beforePeriod += page.beforePeriod;
    for (const [key, amount] of page.valuations) valuations.set(key, amount);
    if (rows.length < RECEIPT_BATCH_SIZE) break;
    afterId = rows[rows.length - 1].id;
  }
  return { total, beforePeriod, valuations };
}
