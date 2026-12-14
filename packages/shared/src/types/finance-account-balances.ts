/** Ledger balances grouped by currency, with original amounts kept if valuation fails. */
export type FinanceAccountBalances = Array<{ currency: string; balance: number; rateUnavailable?: boolean }>;
