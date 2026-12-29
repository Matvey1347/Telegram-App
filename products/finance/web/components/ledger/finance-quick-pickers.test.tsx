import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ConsumerFinanceInvestment, ConsumerFinanceRegularPayment } from "@telegram-system/shared";
import { QuickInvestmentPicker } from "./finance-quick-investment";
import { QuickRegularPaymentPicker, quickRegularPaymentError } from "./finance-quick-regular-payment";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";

const filters = { status: "ACTIVE", limit: 100 } as const;
const investment = { id: "asset", name: "Studio", currency: "USD", customTypeEmoji: "🏠" } as ConsumerFinanceInvestment;
const payment = { id: "rent", name: "Rent", amount: "42", currency: "EUR", iconPresentation: { type: "unicode", value: "🏡" } } as ConsumerFinanceRegularPayment;

function Pickers() {
  const [asset, setAsset] = useState<ConsumerFinanceInvestment | null>(null);
  const [bill, setBill] = useState<ConsumerFinanceRegularPayment | null>(null);
  return <><QuickInvestmentPicker botId="bot" locale="en" value={asset} onChange={setAsset} /><QuickRegularPaymentPicker botId="bot" locale="en" value={bill} onChange={setBill} /></>;
}

describe("quick entity pickers", () => {
  it("recognizes an import conflict separately from a changed payment", () => {
    const error = { isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } };
    expect(quickRegularPaymentError(error)).toBe("regularPaymentImportInProgress");
  });
  it("shows icons and currency and retains each selected entity", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(consumerFinanceKeys.investments("bot", filters), { pages: [{ items: [investment], nextCursor: null }], pageParams: [undefined] });
    client.setQueryData(consumerFinanceKeys.regularPayments("bot", filters), { pages: [{ items: [payment], nextCursor: null }], pageParams: [undefined] });
    render(<QueryClientProvider client={client}><Pickers /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /choose an investment/i }));
    const assetOption = await screen.findByRole("option", { name: /Studio/ });
    expect(assetOption).toHaveTextContent("🏠");
    expect(assetOption).toHaveTextContent("USD");
    fireEvent.click(assetOption);
    expect(screen.getByRole("button", { name: /Studio/ })).toHaveTextContent("🏠");
    fireEvent.click(screen.getByRole("button", { name: /choose a payment/i }));
    const billOption = await screen.findByRole("option", { name: /Rent/ });
    expect(billOption).toHaveTextContent("🏡");
    expect(billOption).toHaveTextContent("42 EUR");
    fireEvent.click(billOption);
    expect(screen.getByRole("button", { name: /Rent/ })).toHaveTextContent("🏡");
  });
});
