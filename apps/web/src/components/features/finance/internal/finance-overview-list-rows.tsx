import { Eye, Pencil } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { Transaction, Transfer } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { formatDate } from "@/lib/date-format";
import { FinanceActionMenu } from "./finance-action-menu";
import { AccountPreview } from "./finance-format";
import { CurrencyAmount } from "@/components/ui/currency-amount";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { transactionAvatar } from "./transaction-avatar";
import { categoryName, operationTitle } from "./v2/names";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { LinkedAdSaleDateSummary, linkedAdSaleEditable } from "./linked-ad-sale-transaction";
import { useUiText } from "@/i18n/ui-text";

export function FinanceTransactionRow({
  transaction,
  onEdit = () => undefined,
  onDelete = () => undefined,
  readOnly = false,
  timezone,
}: {
  transaction: Transaction;
  onEdit?: () => void;
  onDelete?: () => void;
  /** Reuse the Finance row in a read-only financial context. */
  readOnly?: boolean;
  timezone?: string;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const category = i18n && transaction.categoryRef ? categoryName(transaction.categoryRef, i18n.t) : transaction.categoryRef?.name || transaction.category;
  // Only a server-written description is translated; a deal's own name or a typed text stays as it was.
  const title = (i18n && transaction.systemDescription ? operationTitle(transaction, i18n.t) : transaction.description) || (transaction.categoryRef && category) || (i18n?.t("common.financeRow.transaction") ?? tx("Transaction"));
  const linkedPayment = transaction.adSalePayment;
  const canEditLinked = linkedPayment && linkedAdSaleEditable(linkedPayment);
  const signed = (amount: number | string) => String(transaction.type === "expense" ? -Number(amount) : amount);
  const original = { amount: signed(transaction.amount), currency: transaction.currency };
  const display = transaction.displayAmount
    ? { ...transaction.displayAmount, amount: signed(transaction.displayAmount.amount) }
    : original;
  return (
    <div
      data-finance-row="transaction"
      className={`relative grid gap-3 border-b border-neutral-800 bg-neutral-950 px-4 py-3 last:border-0 sm:items-center ${readOnly ? "sm:grid-cols-[minmax(0,1fr)_auto]" : linkedPayment ? "pr-16 sm:grid-cols-[minmax(0,1fr)_auto_40px] sm:pr-4" : "pr-12 sm:grid-cols-[minmax(0,1fr)_auto_32px] sm:pr-4"}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <IconAvatar
          icon={transactionAvatar(transaction)}
          label={transaction.description || transaction.category}
          size="md"
        />
        <div className="min-w-0">
          <div className="truncate font-medium text-white">
            {title}
          </div>
          <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs text-neutral-500">
            <span className="flex min-w-0 items-center gap-1">
              <IconAvatar
                icon={transaction.categoryRef?.iconPresentation}
                label={category}
                size="xs"
                bordered={false}
                className="!h-3.5 !w-3.5 !bg-transparent text-[10px]"
              />
              <span className="truncate">
                {category}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="flex min-w-0 items-center gap-1">
              <IconAvatar
                icon={transaction.account?.iconPresentation}
                label={transaction.account?.name || (i18n?.t("common.financeRow.account") ?? tx("Account"))}
                size="xs"
                bordered={false}
                className="!h-3.5 !w-3.5 !bg-transparent text-[10px]"
              />
              <span className="truncate">{transaction.account?.name}</span>
            </span>
            {!transaction.adSalePayment && (<>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">{formatDate(transaction.date, i18n?.locale, timezone)}</span>
            </>)}
          </div>
          <LinkedAdSaleDateSummary transaction={transaction} timezone={timezone} />
        </div>
      </div>
      <div className={`font-semibold ${transaction.type === "income" ? "text-emerald-300" : "text-rose-300"}`}>
        {readOnly && !transaction.displayAmount ? (
          <CurrencyAmount displayOnly amount={original.amount} currency={original.currency} />
        ) : (
          <DisplayMoneyAmount money={display} compact={false} />
        )}
        {!readOnly && display.currency !== original.currency && (
          <div className="text-xs font-normal text-neutral-400">
            <DisplayMoneyAmount money={original} compact={false} />
          </div>
        )}
      </div>
      {!readOnly ? (
        <div
          data-finance-row-actions="true"
          className="absolute right-3 top-3 sm:static"
        >
          {linkedPayment ? (
            <Button type="button" variant="secondary" className="!h-10 !w-10 !p-0"
              aria-label={canEditLinked ? tx("Edit transaction") : tx("View transaction details")} onClick={onEdit}>
              {canEditLinked ? <Pencil aria-hidden /> : <Eye aria-hidden />}
            </Button>
          ) : <FinanceActionMenu label={tx("transaction")} onEdit={onEdit} onDelete={onDelete} />}
        </div>
      ) : null}
    </div>
  );
}

export function FinanceTransferRow({
  transfer,
  onEdit,
  onDelete,
}: {
  transfer: Transfer;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const tx = useUiText();
  return (
    <div
      data-finance-row="transfer"
      className="relative grid gap-3 rounded-xl border border-neutral-800 bg-neutral-950 px-4 py-3 pr-12 md:grid-cols-2 md:items-center md:pr-4"
    >
      <div className="min-w-0 md:pr-10">
        <TransferAccount
          account={transfer.fromAccount}
          label={tx("Withdrawn")}
          money={transfer.displayWithdrawal ?? { amount: String(-Number(transfer.fromAmount)), currency: transfer.fromCurrency }}
          amountClassName="text-rose-300"
        />
      </div>
      <TransferFlowArrow />
      <div className="min-w-0 md:pl-10 md:pr-8">
        <TransferAccount
          account={transfer.toAccount}
          label={tx("Received")}
          money={transfer.displayReceipt ?? { amount: String(transfer.toAmount), currency: transfer.toCurrency }}
          amountClassName="text-emerald-300"
        />
      </div>
      <div
        data-finance-row-actions="true"
        className="absolute right-3 top-3"
      >
        <FinanceActionMenu
          label={tx("transfer")}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </div>
    </div>
  );
}

function TransferAccount({
  account,
  label,
  money,
  amountClassName,
}: {
  account: Transfer["fromAccount"];
  label: string;
  money: NonNullable<Transfer["displayWithdrawal"]>;
  amountClassName: string;
}) {
  return (
    <div className="min-w-0">
      <AccountPreview account={account} />
      <div className="mt-2 pl-9 text-xs text-neutral-500">
        {label}{" "}
        <span className={`ml-1 font-semibold ${amountClassName}`}>
          <DisplayMoneyAmount money={money} compact={false} />
        </span>
      </div>
    </div>
  );
}

export function TransferFlowArrow() {
  const tx = useUiText();
  return (
    <div
      data-testid="transfer-flow-arrow"
      aria-label={tx("Transfer direction")}
      role="img"
      className="flex h-10 items-center justify-start pl-3 text-neutral-600 md:absolute md:inset-y-0 md:left-1/2 md:h-auto md:w-[72px] md:-translate-x-1/2 md:justify-center md:pl-0"
    >
      <div className="flex h-full flex-col items-center md:hidden">
        <svg className="min-h-0 w-3 flex-1" aria-hidden="true">
          <line
            x1="6"
            y1="0"
            x2="6"
            y2="100%"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
        <svg viewBox="0 0 12 7" className="h-[7px] w-3" aria-hidden="true">
          <path
            d="M1 1l5 5 5-5"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      </div>
      <div className="hidden w-full items-center md:flex">
        <svg className="h-3 min-w-0 flex-1" aria-hidden="true">
          <line
            x1="0"
            y1="6"
            x2="100%"
            y2="6"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
        <svg viewBox="0 0 7 12" className="h-3 w-[7px]" aria-hidden="true">
          <path
            d="M1 1l5 5-5 5"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      </div>
    </div>
  );
}
