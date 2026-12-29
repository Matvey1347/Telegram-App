export const FINANCE_TRASH_RESTORE = Symbol('FINANCE_TRASH_RESTORE');

export type FinanceTrashKind =
  | 'finance_bot_account'
  | 'finance_bot_transaction'
  | 'finance_bot_category'
  | 'finance_bot_transfer';

export interface FinanceTrashRestorePort {
  restore(
    workspaceId: string,
    kind: FinanceTrashKind,
    id: string,
    cutoff: Date,
  ): Promise<{ count: number }>;
}
