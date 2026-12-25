import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import ruCommon from "@/i18n/locales/ru/common";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { AdSaleLeadPricing } from "../../ad-sale-lead-fields";
import { LeadStep, PriceStep } from "./price-step";
import { saleProblem } from "./sale-problems";
import { saleSummary } from "./sale-summary";
import type { NewSale } from "./shared";

function Lead({ start, load }: { start: AdSaleLeadPricing; load?: () => Promise<{ unitPrice: string | null }> }) {
  const [leadPricing, setLeadPricing] = useState(start), [paymentCurrency, setCurrency] = useState("UAH");
  const sale = { leadPricing, setLeadPricing, paymentCurrency, leadPricingInvalid: false, selectedAdvertiserId: load ? "client" : null, advertiserContact: "" } as unknown as NewSale;
  return <>
    <output data-testid="problem">{saleProblem(sale, "lead")}</output>
    <button onClick={() => setCurrency("EUR")}>EUR channel</button>
    <LeadStep sale={sale} load={load} />
  </>;
}
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const problem = () => screen.getByTestId("problem").textContent;

it("does not carry a lead price into another currency until it is entered again", () => {
  renderWithI18n(<Lead start={{ price: "", count: "" }} />);
  type("Price per lead", "50");
  type("Lead count", "20");
  expect(problem()).toBe("");
  fireEvent.click(screen.getByText("EUR channel"));
  expect(problem()).toBe("newSale.problem.leadCurrency");
  type("Lead count", "30");
  expect(problem()).toBe("newSale.problem.leadCurrency");
  type("Price per lead", "1.2");
  expect(problem()).toBe("");
});

it("asks to enter the price of an older draft without a currency again, before and after a change of channels", () => {
  renderWithI18n(<Lead start={{ price: "50", count: "20" }} />);
  expect(problem()).toBe("newSale.problem.leadCurrencyUnknown");
  fireEvent.click(screen.getByText("EUR channel"));
  expect(problem()).toBe("newSale.problem.leadCurrencyUnknown");
  type("Lead count", "30");
  expect(problem()).toBe("newSale.problem.leadCurrencyUnknown");
  type("Price per lead", "1.2");
  expect(problem()).toBe("");
});

it("takes the client's remembered price in the new currency, even when the number is the same", async () => {
  const load = vi.fn(async () => ({ unitPrice: "5" }));
  renderWithI18n(<Lead start={{ price: "", count: "20" }} load={load} />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("5"));
  fireEvent.click(screen.getByText("EUR channel"));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(problem()).toBe(""));
});

it("asks for the sum when the price list has no price for the format", () => {
  const sale = { advertiserContact: "", quotePreview: { hasResolvedQuote: true, errors: [] }, paymentCurrency: "UAH", placements: [], productsByChannelId: {}, commonFormats: [],
    networkPricing: { mode: "total", totalPrice: "0", recommendedTotal: 0, setTotalPrice: vi.fn() } } as unknown as NewSale;
  renderWithI18n(<PriceStep sale={sale} accounts={[]} channels={[]} timezone="UTC" onAccount={vi.fn()} onEdit={vi.fn()} />);
  expect(screen.getByText("The price list has no price for this format: enter the sum.")).toBeVisible();
  expect(screen.queryByText(/By the price list/)).toBeNull();
});

it("says in Russian that the price could not be counted, not the English text of the request", () => {
  const sale = { advertiserContact: "", quotePreview: { hasResolvedQuote: false, errors: ["Could not refresh channel prices. Please try again."] }, paymentCurrency: "UAH", placements: [],
    productsByChannelId: {}, commonFormats: [], networkPricing: { mode: "total", totalPrice: "", recommendedTotal: 0, setTotalPrice: vi.fn() } } as unknown as NewSale;
  render(<I18nProvider initialLocale="ru" preloadedCatalogs={{ common: ruCommon }}>
    <PriceStep sale={sale} accounts={[]} channels={[]} timezone="UTC" onAccount={vi.fn()} onEdit={vi.fn()} /></I18nProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent("Не удалось посчитать цену.");
  expect(screen.queryByText(/Could not refresh/)).toBeNull();
});

it("reads hryvnias in the Russian review as «грн», for a regular sale and for leads", () => {
  const sale = { paymentCurrency: "UAH", paymentAmount: 1050, leadPricing: { price: "12,5", count: "20" }, effectiveChannelIds: [], placements: [],
    productsByChannelId: {}, advertiserContact: "", externalChannelOwner: "", paymentDate: "2026-06-15", paymentTime: "10:00" } as unknown as NewSale;
  const i18n = { locale: "ru", t: (key: string) => key } as unknown as Parameters<typeof saleSummary>[0]["i18n"];
  const rows = saleSummary({ sale, i18n, accounts: [], channels: [], networks: [], timezone: "UTC", choice: "later" });
  renderWithI18n(<>{[...rows.price, ...rows.lead].map(([, value], index) => <div key={index} data-testid="value">{value}</div>)}</>);
  const values = screen.getAllByTestId("value").map(row => row.textContent?.replace(/\s/g, " "));
  expect(values).toEqual(expect.arrayContaining(["1 050 грн", "12,50 грн", "250 грн"]));
  expect(values.join()).not.toContain("UAH");
});
