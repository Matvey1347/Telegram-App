import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { isBuyChannelsCategory, isChannelAdvertisingRevenueCategory } from '../../finance/transactions/transaction-presentation';
import { dashboardCategoryKey } from './dashboard-surface';

type DashboardTransaction = {
  id?: string;
  type: string;
  recognitionStatus?: 'confirmed' | 'scheduled';
  amount?: unknown;
  currency?: string | null;
  amountInPrimaryCurrency: unknown;
  description?: string | null;
  date?: Date;
  category: string;
  categoryId?: string | null;
  telegramChannelId?: string | null;
  adCampaignId?: string | null;
  mutualPromotionParticipantId?: string | null;
  categoryRef?: {
    key?: string | null;
    name?: string | null;
    iconId?: string | null;
    icon?: Parameters<typeof iconToResolvedEmoji>[0] | null;
  } | null;
  icon?: Parameters<typeof iconToResolvedEmoji>[0] | null;
  account?: {
    id: string;
    name: string;
    currency: string;
    icon?: Parameters<typeof iconToResolvedEmoji>[0] | null;
  } | null;
  telegramChannel?: {
    id: string;
    title: string;
    photoUrl?: string | null;
  } | null;
};

const CHANNEL_REVENUE_KEYS = new Set(['channel_advertising_revenue']);
const CHANNEL_EXPENSE_KEYS = new Set([
  'advertising',
  'telegram_ad_sales_reversal',
]);
const BALANCE_ADJUSTMENT_KEYS = new Set([
  'balance_adjustment',
  'fixing_balance',
]);

export function isDashboardRevenueTransaction(
  transaction: DashboardTransaction,
) {
  return (
    transaction.type === 'income' &&
    (Boolean(transaction.recognitionStatus) ||
      (dashboardCategoryKey(transaction) !== 'investment' &&
        !isDashboardBalanceAdjustmentTransaction(transaction)))
  );
}

export function isDashboardAdvertisingRevenueTransaction(
  transaction: DashboardTransaction & {
    telegramAdSalePayment?: { status: string; workspaceId: string } | null;
  },
  workspaceId: string,
) {
  const payment = transaction.telegramAdSalePayment;
  if (payment)
    return (
      transaction.type === 'income' &&
      payment.status === 'ACTIVE' &&
      payment.workspaceId === workspaceId
    );
  return (
    isDashboardRevenueTransaction(transaction) &&
    isChannelAdvertisingRevenueCategory({
      type: 'income',
      key: dashboardCategoryKey(transaction),
      name: transaction.categoryRef?.name ?? transaction.category,
    })
  );
}

export function isDashboardBalanceAdjustmentTransaction(
  transaction: DashboardTransaction,
) {
  return (
    !transaction.recognitionStatus &&
    BALANCE_ADJUSTMENT_KEYS.has(dashboardCategoryKey(transaction))
  );
}

export function isDashboardChannelRevenueTransaction(
  transaction: DashboardTransaction,
) {
  return (
    isDashboardRevenueTransaction(transaction) &&
    (Boolean(transaction.telegramChannelId) ||
      CHANNEL_REVENUE_KEYS.has(dashboardCategoryKey(transaction)))
  );
}

export function isDashboardChannelPurchaseTransaction(
  transaction: DashboardTransaction,
) {
  return (
    transaction.type === 'expense' &&
    isBuyChannelsCategory({
      type: 'expense',
      key: dashboardCategoryKey(transaction),
      name: transaction.categoryRef?.name ?? transaction.category,
    })
  );
}

export function isDashboardChannelExpenseTransaction(
  transaction: DashboardTransaction,
) {
  return (
    transaction.type === 'expense' &&
    !isDashboardInvestmentTransaction(transaction) &&
    (Boolean(
      transaction.telegramChannelId ||
      transaction.adCampaignId ||
      transaction.mutualPromotionParticipantId,
    ) ||
      isDashboardChannelPurchaseTransaction(transaction) ||
      CHANNEL_EXPENSE_KEYS.has(dashboardCategoryKey(transaction)))
  );
}

export function buildDashboardCashFlowBreakdown(
  revenue: DashboardTransaction[],
  expenses: DashboardTransaction[],
  excludedAdjustments: DashboardTransaction[],
) {
  const sum = (rows: DashboardTransaction[]) =>
    rows.reduce(
      (total, transaction) =>
        total + Number(transaction.amountInPrimaryCurrency ?? 0),
      0,
    );
  const channelIncome = revenue.filter(isDashboardChannelRevenueTransaction);
  const channelExpenses = expenses.filter(isDashboardChannelExpenseTransaction);
  const channelIncomeTotal = sum(channelIncome);
  const channelExpensesTotal = sum(channelExpenses);
  return {
    income: {
      channels: channelIncomeTotal,
      other: sum(revenue) - channelIncomeTotal,
    },
    expenses: {
      channels: channelExpensesTotal,
      other: sum(expenses) - channelExpensesTotal,
    },
    excludedBalanceAdjustments: sum(excludedAdjustments),
  };
}

export function isDashboardInvestmentTransaction(
  transaction: DashboardTransaction,
) {
  return (
    !transaction.recognitionStatus &&
    ['investment', 'investment_return'].includes(
      dashboardCategoryKey(transaction),
    )
  );
}

export function revenuePerActiveSubscriber(
  revenue: number,
  activeSubscribers: number,
) {
  return activeSubscribers > 0 ? revenue / activeSubscribers : null;
}
