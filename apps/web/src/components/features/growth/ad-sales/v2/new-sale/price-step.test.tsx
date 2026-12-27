import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import ruCommon from "@/i18n/locales/ru/common";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { AdSaleLeadPricing } from "../../ad-sale-lead-fields";
import { LeadStep, PriceStep, useChannelLeadPrice, type ClientChannelPrice } from "./price-step";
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

function ChannelLead({ sale, channelPrices, selectedClientChannelId, clientPrice = null, visible = true, enabled = true, load }: {
  sale: NewSale; channelPrices?: ClientChannelPrice[]; selectedClientChannelId?: string; visible?: boolean; enabled?: boolean;
  clientPrice?: { leadUnitPrice: string | null; leadCurrency: string | null } | null;
  load?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>;
}) {
  const chosenChannelIds = selectedClientChannelId ? [selectedClientChannelId] : [];
  useChannelLeadPrice({ sale, channelPrices, clientPrice, chosenChannelIds, enabled, load });
  return visible ? <LeadStep sale={sale} channelPrices={channelPrices ?? []} /> : null;
}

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

it("uses the client's last price when none of its channels has a price", async () => {
  const prices: ClientChannelPrice[] = [{ id: "channel", leadUnitPrice: null, leadCurrency: null }];
  const load = vi.fn(async (client: string) => ({ unitPrice: client === "a" ? "10" : "20" }));
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
    const [client, setClient] = useState("a");
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: client, advertiserContact: "" } as unknown as NewSale;
    return <><button onClick={() => setClient(client === "a" ? "b" : "a")}>Other client</button><ChannelLead sale={sale} channelPrices={prices} load={load} /></>;
  }
  renderWithI18n(<Form />);
  const field = screen.getByRole("textbox", { name: "Price per lead" });
  await waitFor(() => expect(field).toHaveValue("10"));
  fireEvent.click(screen.getByText("Other client"));
  await waitFor(() => expect(field).toHaveValue("20"));
  type("Price per lead", "30");
  expect(field).toHaveValue("30");
  expect(load).toHaveBeenCalledWith("b", "UAH");
  const calls = load.mock.calls.length;
  fireEvent.click(screen.getByText("Other client"));
  expect(field).toHaveValue("30");
  expect(load).toHaveBeenCalledTimes(calls);
});

it("does not use the last price when any channel has a price, even for an unpriced selected channel", async () => {
  const load = vi.fn(async () => ({ unitPrice: "50" }));
  const prices: ClientChannelPrice[] = [
    { id: "a", leadUnitPrice: "10", leadCurrency: "UAH" }, { id: "b", leadUnitPrice: null, leadCurrency: null },
  ];
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <ChannelLead sale={sale} channelPrices={prices} selectedClientChannelId="b" load={load} />;
  }
  renderWithI18n(<Form />);
  expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("");
  expect(load).not.toHaveBeenCalled();
});

it("drops a late last-price answer and never replaces typed input", async () => {
  let answerA: (value: { unitPrice: string | null }) => void = () => undefined;
  const load = vi.fn((client: string) => client === "a" ? new Promise<{ unitPrice: string | null }>(resolve => { answerA = resolve; }) : Promise.resolve({ unitPrice: "20" }));
  const prices: ClientChannelPrice[] = [];
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
    const [client, setClient] = useState("a");
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: client, advertiserContact: "" } as unknown as NewSale;
    return <><button onClick={() => setClient("b")}>Other client</button><ChannelLead sale={sale} channelPrices={prices} load={load} /></>;
  }
  renderWithI18n(<Form />);
  fireEvent.click(screen.getByText("Other client"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("20"));
  type("Price per lead", "30");
  answerA({ unitPrice: "10" });
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("30"));
});

it("keeps a price typed while the last-price request is pending", async () => {
  let answer: (value: { unitPrice: string | null }) => void = () => undefined;
  const load = vi.fn(() => new Promise<{ unitPrice: string | null }>(resolve => { answer = resolve; }));
  const prices: ClientChannelPrice[] = [];
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <ChannelLead sale={sale} channelPrices={prices} load={load} />;
  }
  renderWithI18n(<Form />);
  type("Price per lead", "30");
  answer({ unitPrice: "10" });
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("30"));
});

it("clears an automatic last price while the new currency's price is loading", async () => {
  const prices: ClientChannelPrice[] = [];
  const load = vi.fn((_client: string, currency: string) => currency === "UAH" ? Promise.resolve({ unitPrice: "10" }) : new Promise<{ unitPrice: string | null }>(() => undefined));
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
    const [currency, setCurrency] = useState("UAH");
    const sale = { leadPricing, setLeadPricing, paymentCurrency: currency, selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <><button onClick={() => setCurrency("EUR")}>EUR</button><ChannelLead sale={sale} channelPrices={prices} load={load} /></>;
  }
  renderWithI18n(<Form />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("10"));
  fireEvent.click(screen.getByText("EUR"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue(""));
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

it("prefills the sole client channel price in the deal currency", async () => {
  function Form() {
    const [leadPricing, setLeadPricing] = useState({ price: "", count: "" });
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <ChannelLead sale={sale} channelPrices={[{ id: "channel", leadUnitPrice: "12.50", leadCurrency: "UAH" }]} />;
  }
  renderWithI18n(<Form />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("12.50"));
});

it("waits for a channel when several have prices, then follows the selection without replacing typed input", async () => {
  function Form() {
    const [leadPricing, setLeadPricing] = useState({ price: "", count: "" });
    const [selected, setSelected] = useState("");
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <><button onClick={() => setSelected("a")}>A</button><button onClick={() => setSelected("b")}>B</button>
      <ChannelLead sale={sale} selectedClientChannelId={selected} channelPrices={[
        { id: "a", leadUnitPrice: "10", leadCurrency: "UAH" }, { id: "b", leadUnitPrice: "20", leadCurrency: "UAH" },
      ]} /></>;
  }
  renderWithI18n(<Form />);
  const field = screen.getByRole("textbox", { name: "Price per lead" });
  expect(field).toHaveValue("");
  fireEvent.click(screen.getByText("A"));
  await waitFor(() => expect(field).toHaveValue("10"));
  fireEvent.click(screen.getByText("B"));
  await waitFor(() => expect(field).toHaveValue("20"));
  type("Price per lead", "30");
  fireEvent.click(screen.getByText("A"));
  expect(field).toHaveValue("30");
  type("Price per lead", "");
  fireEvent.click(screen.getByText("B"));
  expect(field).toHaveValue("");
});

it("updates an automatic price after returning to the lead step and choosing another channel", async () => {
  function Form() {
    const [leadPricing, setLeadPricing] = useState({ price: "", count: "" });
    const [selected, setSelected] = useState("a"), [visible, setVisible] = useState(true);
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <><output data-testid="stored-price">{leadPricing.price}</output><button onClick={() => setVisible(!visible)}>Toggle</button><button onClick={() => setSelected("b")}>B</button>
      <ChannelLead visible={visible} sale={sale} selectedClientChannelId={selected} channelPrices={[
        { id: "a", leadUnitPrice: "10", leadCurrency: "UAH" }, { id: "b", leadUnitPrice: "20", leadCurrency: "UAH" },
      ]} /></>;
  }
  renderWithI18n(<Form />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("10"));
  fireEvent.click(screen.getByText("Toggle"));
  fireEvent.click(screen.getByText("B"));
  await waitFor(() => expect(screen.getByTestId("stored-price")).toHaveTextContent("20"));
  fireEvent.click(screen.getByText("Toggle"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("20"));
});

it("does not reinterpret a channel price in a different deal currency", async () => {
  function Form() {
    const [leadPricing, setLeadPricing] = useState({ price: "", count: "" });
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <ChannelLead sale={sale} channelPrices={[{ id: "channel", leadUnitPrice: "10", leadCurrency: "EUR" }]} />;
  }
  renderWithI18n(<Form />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue(""));
});

it("keeps a resumed or possibly sent price while suggestions are held or the channel request is loading", async () => {
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "10", count: "2", currency: "UAH", source: "channel", sourceAdvertiserId: "client" });
    const [enabled, setEnabled] = useState(false), [loaded, setLoaded] = useState(false);
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <><button onClick={() => setEnabled(true)}>Release</button><button onClick={() => setLoaded(true)}>Load</button><button onClick={() => setLoaded(false)}>Loading</button>
      <ChannelLead sale={sale} enabled={enabled} channelPrices={loaded ? [{ id: "channel", leadUnitPrice: "20", leadCurrency: "UAH" }] : undefined} /></>;
  }
  renderWithI18n(<Form />);
  const field = screen.getByRole("textbox", { name: "Price per lead" });
  expect(field).toHaveValue("10");
  fireEvent.click(screen.getByText("Load"));
  expect(field).toHaveValue("10");
  fireEvent.click(screen.getByText("Loading"));
  fireEvent.click(screen.getByText("Release"));
  expect(field).toHaveValue("10");
  fireEvent.click(screen.getByText("Load"));
  await waitFor(() => expect(field).toHaveValue("20"));
});

it.each(["b", null])("clears the previous client's automatic price while client %s is loading", async nextClient => {
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "10", count: "2", currency: "UAH", source: "channel", sourceAdvertiserId: "a" });
    const [client, setClient] = useState<string | null>("a");
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: client, advertiserContact: "" } as unknown as NewSale;
    return <><button onClick={() => setClient(nextClient)}>Other client</button><ChannelLead sale={sale} channelPrices={undefined} /></>;
  }
  renderWithI18n(<Form />);
  fireEvent.click(screen.getByText("Other client"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue(""));
});

it("keeps an automatic price belonging to a restored client when channel loading fails", async () => {
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
    const [client, setClient] = useState<string | null>(null), [enabled, setEnabled] = useState(false);
    const sale = { leadPricing, setLeadPricing, paymentCurrency: "UAH", selectedAdvertiserId: client, advertiserContact: "" } as unknown as NewSale;
    return <><button onClick={() => { setClient("client"); setLeadPricing({ price: "10", count: "2", currency: "UAH", source: "channel", sourceAdvertiserId: "client" }); }}>Restore</button>
      <button onClick={() => setEnabled(true)}>Release</button><ChannelLead sale={sale} enabled={enabled} channelPrices={undefined} /></>;
  }
  renderWithI18n(<Form />);
  fireEvent.click(screen.getByText("Restore"));
  fireEvent.click(screen.getByText("Release"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("10"));
});

it("asks for the sum when the price list has no price for the format", () => {
  const sale = { advertiserContact: "", quotePreview: { hasResolvedQuote: true, errors: [] }, paymentCurrency: "UAH", placements: [], productsByChannelId: {}, commonFormats: [],
    networkPricing: { mode: "total", totalPrice: "0", recommendedTotal: 0, setTotalPrice: vi.fn() } } as unknown as NewSale;
  renderWithI18n(<PriceStep sale={sale} accounts={[]} channels={[]} timezone="UTC" onAccount={vi.fn()} onEdit={vi.fn()} />);
  expect(screen.getByText("The price list has no price for this format: enter the sum.")).toBeVisible();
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
  const rows = saleSummary({ sale, i18n, accounts: [], channels: [], networks: [], timezone: "UTC" });
  renderWithI18n(<>{[...rows.price, ...rows.lead].map(([, value], index) => <div key={index} data-testid="value">{value}</div>)}</>);
  const values = screen.getAllByTestId("value").map(row => row.textContent?.replace(/\s/g, " "));
  expect(values).toEqual(expect.arrayContaining(["1 050грн", "12,50грн", "250грн"]));
  expect(values.join()).not.toContain("UAH");
});

const client = { leadUnitPrice: "7", leadCurrency: "UAH" };
it.each([
  ["the channel's own price", "a", "UAH", "10"],
  ["the client's price for a channel without one", "b", "UAH", "7"],
  ["the client's price for a link outside the channels", "other", "UAH", "7"],
  ["nothing in another currency", "b", "EUR", ""],
])("fills %s", async (_name, chosen, paymentCurrency, price) => {
  const load = vi.fn(async () => ({ unitPrice: "50" }));
  function Form() {
    const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
    const sale = { leadPricing, setLeadPricing, paymentCurrency, selectedAdvertiserId: "client", advertiserContact: "" } as unknown as NewSale;
    return <ChannelLead sale={sale} selectedClientChannelId={chosen} clientPrice={client} load={load} channelPrices={[
      { id: "a", leadUnitPrice: "10", leadCurrency: "UAH" }, { id: "b", leadUnitPrice: null, leadCurrency: null },
    ]} />;
  }
  renderWithI18n(<Form />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue(price));
  expect(load).not.toHaveBeenCalled();
});
