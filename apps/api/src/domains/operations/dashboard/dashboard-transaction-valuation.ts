// Existing Dashboard callers retain their names; current-primary historical
// valuation is shared by Dashboard and channel / Ad Sales financial reads.
export {
  historicalValuationKey as dashboardValuationKey,
  valueHistoricalAmounts as valueDashboardTransactions,
} from '../../../common/analytics/historical-amount-valuation';
