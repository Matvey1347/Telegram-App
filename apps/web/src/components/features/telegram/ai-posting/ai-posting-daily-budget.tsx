import { Card, FormField, ToggleRow } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { useUiText } from "@/i18n/ui-text";

export function AiPostingDailyBudget({ enabled, amount, invalid, onChange }: {
  enabled: boolean;
  amount: string;
  invalid: boolean;
  onChange: (value: { aiDailyBudgetEnabled?: boolean; aiDailyBudget?: string }) => void;
}) {
  const tx = useUiText();
  return (
    <Card className="space-y-4 bg-neutral-900/60">
      <ToggleRow checked={enabled} onChange={(aiDailyBudgetEnabled) => onChange({ aiDailyBudgetEnabled })}
        label={tx("Limit daily AI spending")}
        description={tx("The limit resets at midnight UTC and applies to paid AI operations for this channel.")} />
      <FormField label={tx("Daily AI budget (USD)")} as="label"
        error={invalid ? tx("Enter a non-negative amount with up to 12 decimal places.") : undefined}>
        <CurrencyAmountInput currency="USD" inputMode="decimal" value={amount}
          onChange={(event) => onChange({ aiDailyBudget: event.currentTarget.value })} />
      </FormField>
    </Card>
  );
}
