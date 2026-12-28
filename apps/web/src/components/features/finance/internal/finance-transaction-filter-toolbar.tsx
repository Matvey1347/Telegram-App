import { Search } from "lucide-react";
import type { Account, TransactionCategory } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { Input, Select } from "@/components/ui/primitives";
import { entityOptionIcon } from "@/components/ui/option-icon";
import { useUiText } from "@/i18n/ui-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { categoryNames } from "./v2/names";

export function FinanceTransactionFilterToolbar({
  accounts,
  categories,
  search,
  accountId,
  categoryId,
  onSearchChange,
  onAccountChange,
  onAccountFocus,
  onCategoryChange,
}: {
  accounts: Account[];
  categories: TransactionCategory[];
  search: string;
  accountId: string;
  categoryId: string;
  onSearchChange: (value: string) => void;
  onAccountChange: (value: string) => void;
  onAccountFocus: () => void;
  onCategoryChange: (value: string) => void;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const categoryLabel = i18n ? categoryNames(categories, i18n.t) : (category: TransactionCategory) => category.name;
  return (
    <div className="mb-3 grid gap-2 sm:grid-cols-3">
      <label className="relative">
        <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
        <Input aria-label={tx("Search transactions")} value={search} onChange={(event) => onSearchChange(event.target.value)} className="pl-9" placeholder={tx("Search transactions")} />
      </label>
      <Select aria-label={tx("Filter transactions by account")} value={accountId} onFocus={onAccountFocus} onChange={(event) => onAccountChange(event.target.value)}>
        <option value="">{tx("All accounts")}</option>
        {accounts.map((account) => <option key={account.id} value={account.id} {...entityOptionIcon(account)}>{accountDisplayName(account)}</option>)}
      </Select>
      <Select aria-label={tx("Filter transactions by category")} value={categoryId} onChange={(event) => onCategoryChange(event.target.value)}>
        <option value="">{tx("All categories")}</option>
        {categories.map((category) => <option key={category.id} value={category.id} {...entityOptionIcon(category)}>{categoryLabel(category)}</option>)}
      </Select>
    </div>
  );
}
