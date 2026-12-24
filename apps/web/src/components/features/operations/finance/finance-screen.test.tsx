import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import type { SaleWindowProps } from "@/components/features/finance/internal/internal-finance-overview";
import { FinanceScreen } from "./finance-screen";

const state = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: false, permissionKeys: state.keys } } }) }));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: { getSale: vi.fn() } }));
vi.mock("@/components/features/finance/internal/internal-finance-overview", () => ({
  InternalFinanceOverview: ({ saleWindow: SaleWindow }: { saleWindow: React.ComponentType<SaleWindowProps> }) =>
    <SaleWindow saleId="deal" onClose={() => {}} fallback={<p>plain operation</p>} />,
}));
// The window itself belongs to Sales and has its own tests; here only which window opens matters.
vi.mock("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor", () => ({
  PublicationCalendarEventEditor: ({ event }: { event: { kind: string; adSaleId: string } }) => <p>{event.kind} {event.adSaleId}</p>,
}));

const show = (client = new QueryClient()) => render(<QueryClientProvider client={client}><FinanceScreen /></QueryClientProvider>);
beforeEach(() => { vi.clearAllMocks(); state.keys = ["adSales.sales.view"]; });

it("opens the deal window of Today for an advertising payment", async () => {
  vi.mocked(telegramAdSalesApi.getSale).mockResolvedValue({ id: "deal" } as never);
  show();
  expect(await screen.findByText("AD deal")).toBeVisible();
  expect(screen.queryByText("plain operation")).toBeNull();
});

it("keeps the plain operation without access to sales and does not ask for the deal", () => {
  state.keys = ["finance.view"];
  show();
  expect(screen.getByText("plain operation")).toBeVisible();
  expect(telegramAdSalesApi.getSale).not.toHaveBeenCalled();
});

it("keeps the plain operation when the deal is gone", async () => {
  vi.mocked(telegramAdSalesApi.getSale).mockRejectedValue(new Error("404"));
  show();
  expect(await screen.findByText("plain operation")).toBeVisible();
});

/** The deal was opened before, so the browser still remembers it. */
const remembered = () => {
  const client = new QueryClient();
  client.setQueryData(telegramAdSalesKeys.detail("deal", undefined), { id: "deal" });
  return client;
};

it.each([403, 404])("replaces a remembered deal with the plain operation once the server answers %s", async status => {
  vi.mocked(telegramAdSalesApi.getSale).mockRejectedValue({ response: { status } });
  show(remembered());
  expect(await screen.findByText("plain operation")).toBeVisible();
  expect(screen.queryByText("AD deal")).toBeNull();
});

it("keeps the open deal when only the connection failed", async () => {
  const client = remembered();
  vi.mocked(telegramAdSalesApi.getSale).mockRejectedValue({ response: { status: 502 } });
  show(client);
  await waitFor(() => expect(client.getQueryState(telegramAdSalesKeys.detail("deal", undefined))?.status).toBe("error"));
  expect(await screen.findByText("AD deal")).toBeVisible();
});
