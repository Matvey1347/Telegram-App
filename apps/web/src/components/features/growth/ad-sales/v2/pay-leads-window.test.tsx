import "@/components/ui/v2/dialog-test";
import { NewDesignNavigation } from "@/components/navigation/new-design-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { beforeEach, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PayLeadsModal } from "../pay-leads-modal";
import { StepRefusal } from "@/components/ui/v2/step-parts";
import { PaidAtFields } from "./new-sale/price-step";

const api = vi.hoisted(() => ({ listSalesPage: vi.fn(), payLeads: vi.fn() }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api,
  accountsApi: { list: async () => [
    { id: "usd", name: "Dollars", currency: "USD", isActive: true }, { id: "uah", name: "Card", currency: "UAH", isActive: true }] },
}));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({ pending: false, run: async (fn: () => Promise<void>) => {
    try { await fn(); return { status: "success" }; } catch (error) { return { status: "error", error }; }
  } }),
}));

const deal = (id: string, client: string, channel: string, more = {}) => ({ id, advertiserId: `id-${client}`, advertiserSummary: { displayName: client },
  settlementCurrency: "UAH", dealKind: "LEADS", status: "CONFIRMED", totalPaidAmount: "0", outstandingAmount: "0",
  placements: [{ telegramChannelId: channel, scheduledAt: "2026-06-15T09:00:00.000Z", timezone: "UTC" }], ...more });
const onClose = vi.fn();
const channels = [{ id: "c1", title: "🌸 City" }, { id: "c2", title: "Garden 🌳" }, { id: "c3", title: "River" }];
const page = (client = new QueryClient()) => <AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}>
  <QueryClientProvider client={client}><PayLeadsModal channels={channels} onClose={onClose} /></QueryClientProvider>
</AppearanceProvider>;
const open = () => renderWithI18n(page());
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const submit = () => button("Record leads payment");
const box = (name: RegExp) => screen.getByRole("checkbox", { name });
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function choose(client: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Client" }));
  fireEvent.click(screen.getByRole("option", { name: new RegExp(client) }));
}
const sent = () => api.payLeads.mock.calls.map(call => call[0]);

beforeEach(() => {
  localStorage.clear();
  onClose.mockClear();
  api.payLeads.mockReset().mockResolvedValue({});
  api.listSalesPage.mockReset().mockResolvedValue({ items: [
    deal("a1", "Ann", "c1", { leadUnitPrice: "2.5", leadCount: 40 }), deal("a2", "Ann", "c2", { leadUnitPrice: "7", leadCount: 10 }),
    deal("a3", "Ann", "c3", { leadUnitPrice: "3", leadCount: 5, totalPaidAmount: "15" }), deal("b1", "Bob", "c1"),
    deal("b2", "Bob", "c2", { settlementCurrency: "USD" }),
  ] });
});

it("shows only the deals of the chosen client, with the price of each and no emoji in channel names", async () => {
  open();
  expect(await screen.findByRole("button", { name: "Client" })).toHaveTextContent("Choose a client");
  expect(screen.queryByRole("checkbox")).toBeNull();
  await choose("Ann");
  const unpaid = screen.getByRole("region", { name: "Unpaid deals" });
  expect(within(unpaid).getAllByRole("checkbox")).toHaveLength(2);
  expect(within(unpaid).getByRole("checkbox", { name: /^City/ })).toHaveTextContent(/2\.50грн per lead/);
  expect(within(unpaid).getByRole("checkbox", { name: /^Garden/ })).toHaveTextContent(/7грн per lead/);
  expect(document.body).not.toHaveTextContent(/🌸|🌳/);
  expect(submit()).toBeDisabled();
});

it("fills price and count from the deals, selects all, and pays now from the account of that currency", async () => {
  open();
  await choose("Ann");
  fireEvent.click(button("Select all"));
  expect(screen.getByLabelText(/^Price per lead: City/)).toHaveValue("2.5");
  expect(screen.getByLabelText(/^Lead count: Garden/)).toHaveValue("10");
  type(/^Lead count: Garden/, "12");
  type(/^Price per lead: Garden/, "6,5");
  expect(screen.getByTestId("pay-leads-total")).toHaveTextContent("178");
  const before = Date.now();
  fireEvent.click(submit());
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ accountId: "uah", currency: "UAH", advertiserId: "id-Ann", sales: [
    { saleId: "a1", count: 40, unitPrice: 2.5, paidAmount: 0 }, { saleId: "a2", count: 12, unitPrice: 6.5, paidAmount: 0 }] });
  expect(Date.parse(sent()[0].paidAt)).toBeGreaterThan(before - 60_000);
});

it("splits one amount over the ticked deals to the cent", async () => {
  open();
  await choose("Ann");
  fireEvent.click(button("Select all"));
  fireEvent.click(button("One amount"));
  expect(submit()).toBeDisabled();
  type("Amount received", "100,01");
  // 40 × 2.5 against 10 × 7.
  expect(screen.getByText(/^58\.83/)).toBeVisible();
  expect(screen.getByText(/^41\.18/)).toBeVisible();
  fireEvent.click(submit());
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]).toMatchObject({ totalAmount: 100.01, sales: [{ saleId: "a1", amount: 58.83, paidAmount: 0 }, { saleId: "a2", amount: 41.18, paidAmount: 0 }] });
  expect(sent()[0].sales[0]).not.toHaveProperty("count");
});

it("never puts deals in different currencies into one payment", async () => {
  open();
  await choose("Bob");
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  fireEvent.click(box(/^City/));
  fireEvent.click(button(/USD|\$/));
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  expect(box(/^Garden/)).not.toBeChecked();
  fireEvent.click(box(/^Garden/));
  type(/^Price per lead/, "2");
  type(/^Lead count/, "3");
  fireEvent.click(submit());
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]).toMatchObject({ accountId: "usd", currency: "USD", sales: [{ saleId: "b2", count: 3, unitPrice: 2 }] });
});

it("adds a payment to a paid deal only when it was ticked as a paid one", async () => {
  open();
  await choose("Ann");
  fireEvent.click(button("Select all"));
  expect(box(/^River/)).not.toBeChecked();
  fireEvent.click(button("Clear selection"));
  fireEvent.click(box(/^River/));
  expect(screen.getByLabelText(/^Lead count: River/)).toHaveValue("");
  type(/^Lead count: River/, "2");
  fireEvent.click(submit());
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0].sales).toEqual([{ saleId: "a3", count: 2, unitPrice: 3, paidAmount: 15 }]);
});

it("repeats a payment with an unknown outcome under one key, also when the deal already looks paid", async () => {
  api.payLeads.mockRejectedValue(new Error("Network Error"));
  const first = open();
  await choose("Ann");
  fireEvent.click(box(/^City/));
  api.listSalesPage.mockResolvedValue({ items: [deal("a1", "Ann", "c1", { leadUnitPrice: "2.5", leadCount: 40, totalPaidAmount: "100" })] });
  fireEvent.click(submit());
  expect(await screen.findByText(/Some ticked deals have changed/)).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  first.unmount();
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  expect(await screen.findByText(/Some ticked deals have changed/)).toBeVisible();
  fireEvent.click(submit());
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toMatchObject({ idempotencyKey: sent()[0].idempotencyKey, sales: sent()[0].sales });
  type(/^Lead count: City/, "39");
  fireEvent.click(submit());
  await waitFor(() => expect(sent()).toHaveLength(3));
  expect(sent()[2].idempotencyKey).not.toBe(sent()[0].idempotencyKey);
  expect(sent()[2].sales[0].paidAmount).toBe(0);
});

it("gives an edited amount or another set of deals its own key, and the first payment its old one", async () => {
  api.payLeads.mockRejectedValue(new Error("Network Error"));
  open();
  await choose("Ann");
  fireEvent.click(button("Select all"));
  fireEvent.click(button("One amount"));
  const send = async (times: number) => { fireEvent.click(submit()); await waitFor(() => expect(sent()).toHaveLength(times)); };
  type("Amount received", "10");
  await send(1);
  type("Amount received", "100");
  await send(2);
  fireEvent.click(box(/^Garden/));
  await send(3);
  fireEvent.click(box(/^Garden/));
  type("Amount received", "10");
  await send(4);
  const keys = sent().map(call => call.idempotencyKey);
  expect(new Set(keys.slice(0, 3)).size).toBe(3);
  expect(keys[3]).toBe(keys[0]);
});

it("keeps what was typed when the server says the deals have changed, and sends the new parts next", async () => {
  api.payLeads.mockRejectedValueOnce(new AxiosError("Conflict", "ERR", undefined, undefined, { status: 409, data: {} } as AxiosResponse));
  open();
  await choose("Ann");
  fireEvent.click(button("Select all"));
  fireEvent.click(button("One amount"));
  type("Amount received", "100");
  api.listSalesPage.mockResolvedValue({ items: [
    deal("a1", "Ann", "c1", { leadUnitPrice: "3", leadCount: 10 }), deal("a2", "Ann", "c2", { leadUnitPrice: "1", leadCount: 10 })] });
  fireEvent.click(submit());
  expect(await screen.findByText(/The deals have changed, nothing is recorded/)).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Amount received")).toHaveValue("100");
  expect(await screen.findByText(/^75/)).toBeVisible();
  fireEvent.click(submit());
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(sent()[1].sales).toEqual([{ saleId: "a1", amount: 75, paidAmount: 0 }, { saleId: "a2", amount: 25, paidAmount: 0 }]);
  expect(sent()[1].idempotencyKey).not.toBe(sent()[0].idempotencyKey);
});

it("notices a further payment on a deal that was already paid", async () => {
  api.payLeads.mockRejectedValueOnce(new Error("Network Error"));
  open();
  await choose("Ann");
  fireEvent.click(box(/^River/));
  type(/^Lead count: River/, "2");
  api.listSalesPage.mockResolvedValue({ items: [deal("a3", "Ann", "c3", { leadUnitPrice: "3", leadCount: 7, totalPaidAmount: "21" })] });
  fireEvent.click(submit());
  expect(await screen.findByText(/Some ticked deals have changed/)).toBeVisible();
  fireEvent.click(submit());
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1].sales).toEqual([{ saleId: "a3", count: 2, unitPrice: 3, paidAmount: 15 }]);
});

it("asks about the started payment on closing and forgets a deleted draft", async () => {
  open();
  await choose("Bob");
  fireEvent.click(button("Cancel"));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(button("Continue editing"));
  expect(button("Client")).toHaveTextContent("Bob");
  fireEvent.click(button("Cancel"));
  fireEvent.click(button("Delete draft"));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(Object.keys(localStorage).filter(key => localStorage.getItem(key)?.includes("id-Bob"))).toEqual([]);
});

it("links a wrong payment time to its message", async () => {
  open();
  await choose("Ann");
  fireEvent.click(box(/^City/));
  const time = screen.getByLabelText("Payment time");
  expect(time).toBeValid();
  fireEvent.change(time, { target: { value: "99:99" } });
  expect(time).toBeInvalid();
  expect(time).toHaveAccessibleDescription(screen.getByRole("alert").textContent!);
  expect(submit()).toBeDisabled();
});

it("reads hryvnias as «грн» and speaks Russian", async () => {
  render(<I18nProvider initialLocale="ru">{page()}</I18nProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Клиент" }));
  fireEvent.click(screen.getByRole("option", { name: /Ann/ }));
  expect(screen.getByRole("checkbox", { name: /^City/ })).toHaveTextContent("2,50грн за заявку");
  expect(document.body).not.toHaveTextContent("UAH");
});

it("keeps /new in the CRM link when the window is opened by the new address", () => {
  renderWithI18n(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><NewDesignNavigation active>
    <QueryClientProvider client={new QueryClient()}><PayLeadsModal channels={[]} onClose={onClose} /></QueryClientProvider>
  </NewDesignNavigation></AppearanceProvider>);
  expect(screen.getByRole("link", { name: "Go to CRM" })).toHaveAttribute("href", "/new/ad-sales");
});

it("marks the payment date itself when the date is wrong", async () => {
  localStorage.clear();
  renderWithI18n(<StepRefusal value="reason"><PaidAtFields invalid date="" time="10:00" onDate={vi.fn()} onTime={vi.fn()} /><p id="reason">Check the date</p></StepRefusal>);
  const date = screen.getByRole("button", { name: /Payment date/ });
  expect(date).toHaveAccessibleDescription("Check the date");
  expect(date.closest("[data-invalid]")).not.toBeNull();
  expect(screen.getByLabelText("Payment time")).toBeValid();
});

it("shows only the empty message when there are no leads deals", async () => {
  api.listSalesPage.mockResolvedValue({ items: [] });
  open();
  expect(await screen.findByText("No deals for leads yet.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Record leads payment" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

it("keeps the draft confirmation when the selected client's deals disappear", async () => {
  const client = new QueryClient();
  renderWithI18n(page(client));
  await choose("Bob");

  api.listSalesPage.mockResolvedValue({ items: [] });
  await client.invalidateQueries();
  expect(await screen.findByText("No deals for leads yet.")).toBeVisible();

  fireEvent.click(button("Cancel"));
  expect(button("Continue editing")).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
});
