import "@/components/ui/v2/dialog-test";
import { NewDesignNavigation } from "@/components/navigation/new-design-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PayLeadsModal } from "../pay-leads-modal";
import { StepRefusal } from "@/components/ui/v2/step-parts";
import { PaidAtFields } from "./new-sale/price-step";

const api = vi.hoisted(() => ({ listSalesPage: vi.fn(), payLeads: vi.fn() }));
const account = vi.hoisted(() => ({ currency: "EUR" }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api,
  accountsApi: { list: async () => [{ id: "acc", name: "Main", currency: account.currency, isActive: true }] },
}));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({ pending: false, run: async (fn: () => Promise<void>) => {
    try { await fn(); return { status: "success" }; } catch (error) { return { status: "error", error }; }
  } }),
}));

const deal = (id: string, name: string, more = {}) => ({ id, advertiserName: name, settlementCurrency: "EUR", dealKind: "LEADS", status: "CONFIRMED",
  totalPaidAmount: "0", outstandingAmount: "0", placements: [{ telegramChannelId: "c1", scheduledAt: "2026-06-15T09:00:00.000Z", timezone: "UTC" }], ...more });
const onClose = vi.fn();
const page = () => <AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}>
  <QueryClientProvider client={new QueryClient()}><PayLeadsModal channels={[{ id: "c1", title: "City" }]} onClose={onClose} /></QueryClientProvider>
</AppearanceProvider>;
const open = () => renderWithI18n(page());
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  localStorage.clear();
  onClose.mockClear();
  account.currency = "EUR";
  api.payLeads.mockReset().mockResolvedValue({});
  api.listSalesPage.mockResolvedValue({ items: [
    deal("s1", "Ann", { leadCount: 40 }), deal("s2", "Bob"), deal("s3", "Pia", { totalPaidAmount: "10", leadCount: 5 }), deal("s4", "Usd", { settlementCurrency: "USD" }),
  ] });
});

it("pays several unpaid and topped-up deals with one price in one request", async () => {
  open();
  const unpaid = await screen.findByRole("region", { name: "Not paid" }), paid = screen.getByRole("region", { name: "Paid before" });
  expect(within(unpaid).getAllByRole("checkbox")).toHaveLength(2);
  expect(within(unpaid).getByText(/City, .*agreed on 40/)).toBeInTheDocument();
  expect(screen.queryByText("Usd")).toBeNull();
  expect(button("Record leads payment")).toBeDisabled();
  fireEvent.click(within(unpaid).getByRole("checkbox", { name: "Ann" }));
  expect(screen.getByLabelText("Leads: Ann")).toHaveValue("40");
  fireEvent.click(within(paid).getByRole("checkbox", { name: "Pia" }));
  fireEvent.change(screen.getByLabelText("Leads: Pia"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "2,5" } });
  expect(screen.getByTestId("pay-leads-total")).toHaveTextContent(/107[.,]5/);
  fireEvent.click(button("Record leads payment"));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(api.payLeads).toHaveBeenCalledTimes(1);
  expect(api.payLeads.mock.calls[0][0]).toMatchObject({ accountId: "acc", currency: "EUR", unitPrice: 2.5,
    sales: [{ saleId: "s1", count: 40 }, { saleId: "s3", count: 3 }] });
});

it("asks about typed answers on closing, and offers the CRM instead", async () => {
  open();
  await screen.findByRole("region", { name: "Not paid" });
  expect(screen.getByRole("link", { name: "Go to CRM" })).toHaveAttribute("href", "/ad-sales");
  fireEvent.click(screen.getByRole("checkbox", { name: "Bob" }));
  expect(screen.getByLabelText("Leads: Bob")).toHaveValue("1");
  fireEvent.click(button("Cancel"));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(button("Continue editing"));
  expect(screen.getByLabelText("Leads: Bob")).toHaveValue("1");
  fireEvent.click(button("Cancel"));
  fireEvent.click(button("Delete draft"));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(Object.keys(localStorage).filter(key => localStorage.getItem(key)?.includes("s2"))).toEqual([]);
});

it("keeps /new in the CRM link when the window is opened by the new address", () => {
  renderWithI18n(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><NewDesignNavigation active>
    <QueryClientProvider client={new QueryClient()}><PayLeadsModal channels={[]} onClose={onClose} /></QueryClientProvider>
  </NewDesignNavigation></AppearanceProvider>);
  expect(screen.getByRole("link", { name: "Go to CRM" })).toHaveAttribute("href", "/new/ad-sales");
});

it("tops up a partly paid deal like any paid one: the server adds on top, so no rest of the debt is offered", async () => {
  api.listSalesPage.mockResolvedValue({ items: [deal("s5", "Part", { totalPaidAmount: "30", outstandingAmount: "50", leadUnitPrice: "2", leadCount: 40 })] });
  open();
  const paid = await screen.findByRole("region", { name: "Paid before" });
  expect(screen.queryByRole("region", { name: "Not paid" })).toBeNull();
  expect(within(paid).queryByText(/left to pay/)).toBeNull();
  fireEvent.click(within(paid).getByRole("checkbox", { name: "Part" }));
  expect(screen.getByLabelText("Leads: Part")).toHaveValue("1");
});

it("repeats a payment with an unknown outcome under the same key after reopening, and an edited one under a new key", async () => {
  api.payLeads.mockRejectedValue(new Error("Network Error"));
  const first = open();
  fireEvent.click(await screen.findByRole("checkbox", { name: "Ann" }));
  fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "2" } });
  const keys = () => api.payLeads.mock.calls.map(call => call[0].idempotencyKey);
  const pay = async (times: number) => { fireEvent.click(button("Record leads payment")); await waitFor(() => expect(keys()).toHaveLength(times)); };
  await pay(1);
  fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "39" } });
  await pay(2);
  expect(onClose).not.toHaveBeenCalled();
  first.unmount();
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await screen.findByRole("checkbox", { name: "Ann" });
  await pay(3);
  fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "40" } });
  await pay(4);
  expect(keys()[1]).not.toBe(keys()[0]);
  expect(keys().slice(2)).toEqual([keys()[1], keys()[0]]);
});

it("links a wrong payment time to its message", async () => {
  open();
  await screen.findByRole("region", { name: "Not paid" });
  const time = screen.getByLabelText("Payment time");
  expect(time).toBeValid();
  fireEvent.change(time, { target: { value: "99:99" } });
  expect(time).toBeInvalid();
  expect(time).toHaveAccessibleDescription(screen.getByRole("alert").textContent!);
});

it("reads hryvnias as «грн» also when there is no deal to pay for", async () => {
  account.currency = "UAH";
  render(<I18nProvider initialLocale="ru">{page()}</I18nProvider>);
  expect(await screen.findByText("Нет сделок на заявки в грн.")).toBeVisible();
  expect(document.body).not.toHaveTextContent("UAH");
});

it("marks the payment date itself when the date is wrong", async () => {
  localStorage.clear();
  renderWithI18n(<StepRefusal value="reason"><PaidAtFields invalid date="" time="10:00" onDate={vi.fn()} onTime={vi.fn()} /><p id="reason">Check the date</p></StepRefusal>);
  const date = screen.getByRole("button", { name: /Payment date/ });
  expect(date).toHaveAccessibleDescription("Check the date");
  expect(date.closest("[data-invalid]")).not.toBeNull();
  expect(screen.getByLabelText("Payment time")).toBeValid();
});
