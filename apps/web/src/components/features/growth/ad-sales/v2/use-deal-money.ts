import { useDisplayMoneyFormat } from "@/components/ui/use-display-money-format";

/** Sums as the prototype writes them: «2 700», and cents only when there are some. */
export function useDealMoney() {
  const format = useDisplayMoneyFormat();
  return (amount: number | string | null | undefined, currency: string) => format(amount, currency, "code", { compact: true });
}
