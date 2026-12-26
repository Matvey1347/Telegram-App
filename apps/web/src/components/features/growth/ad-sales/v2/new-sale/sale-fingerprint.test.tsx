import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { findAdSaleAttempt } from "@/lib/features/growth/ad-sale-sent-attempts";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { useAdSaleModalController } from "../../ad-sale-modal-controller";
import { normalizeAdSaleModalDraft } from "../../ad-sale-modal-draft";
import { createPlacementDraft } from "../../ad-sale-placement-draft";
import { useCheckoutAttempt } from "./use-checkout-attempt";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/ad-sales/sales" }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(),
  telegramAdSalesApi: { findCheckoutAttempt: async () => ({ recorded: false, saleId: null }), listProductsByChannels: async () => ({}) } }));

const product = { id: "a-24", name: "1/24", currency: "UAH", defaultPricingMode: "CPM", defaultCpm: "100", minimumPrice: "100", estimatedViews: 100, estimatedPrice: "100" } as never;
const accounts = [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }] as never;
const channels = [{ id: "channel-1", title: "City" }, { id: "channel-2", title: "News" }] as never;
const placement = (channelId: string) => createPlacementDraft({ channelId, date: "2026-06-16", time: "14:00", timezone: "UTC", product });
const [first, second] = [placement("channel-1"), placement("channel-2")];
/** A draft as it was kept before a sale could name the client's link. */
const draft = { advertiserContact: "@newclient", advertiserTelegram: "@newclient", selectedAdvertiserId: "client-1", accountId: "account-1", paymentDate: "2026-06-15", paymentTime: "10:00",
  channelSelectionMode: "channels", selectedChannelIds: ["channel-1", "channel-2"], placementDates: ["2026-06-16"], placementDateRange: { from: "2026-06-16", to: "2026-06-16" },
  networkPricingMode: "total", networkTotalPrice: "200", placements: [first, second] };
const leads = { leads: true, leadPrice: "5", leadCount: "20", leadCurrency: "UAH" };
const link = { advertiserId: "client-1", linkId: "link-1", label: "Cooking", own: {} as Record<string, string> };

/** Sends the draft from the window; answers with what a repeat is recognised by and with what was sent. */
async function sent(more: object = {}) {
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-1");
  const none = async () => ({ items: [] }) as never, onSubmit = vi.fn(async (payload: { placements: { advertiserLinkId?: string }[] }) => { void payload; return { sale: { id: "sale-1" } } as never; });
  const client = new QueryClient();
  const props = { open: true, onClose: vi.fn(), accounts, channels, networks: [], productsByChannelId: { "channel-1": [product], "channel-2": [product] }, defaultCurrency: "UAH",
    workspaceTimezone: "UTC", onLoadPublishedPosts: none, onRequestQuotePreview: none, onSearchAdvertisers: none };
  const { result, unmount } = renderHook(() => {
    const attempt = useCheckoutAttempt({ open: true, onSubmit: onSubmit as never });
    const sale = useAdSaleModalController({ ...props, onSubmit: attempt.onSubmit }, { clientByName: true });
    return { sale, attempt };
  }, { wrapper: ({ children }) => <TestI18nProvider><QueryClientProvider client={client}>{children}</QueryClientProvider></TestI18nProvider> });
  result.current.attempt.formRef.current = { draftIds: ["draft-1"], contact: "@newclient" };
  act(() => result.current.sale.restoreDraft(normalizeAdSaleModalDraft({ ...draft, ...more })!));
  await act(async () => { await result.current.sale.submit(); });
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  const answer = { print: findAdSaleAttempt(["draft-1"], "workspace-1")?.sent, links: onSubmit.mock.calls[0][0].placements.map(item => item.advertiserLinkId) };
  unmount();
  return answer;
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-06-15T10:00:00.000Z")); });

// The prints were taken before the client's link existed: a sale sent then and repeated now is still the same sale.
it.each([
  ["an ordinary sale", {}, "894:1vtuw3s4864"],
  ["a free sale", { financeSkipped: true }, "734:h3yollwkqz"],
  ["a sale paid later", { paymentLater: true }, "871:1j9eq6uq4f8"],
  ["a leads deal", leads, "768:1ttk5wl6g71"],
])("recognises %s without a client's link by the same print as before", async (_name, more, print) => {
  expect(await sent(more)).toEqual({ print, links: [undefined, undefined] });
});

it("sends the chosen link, tells a deal with another one apart, and sends none where it does not belong", async () => {
  const [plain, one, other, own] = [await sent(leads), await sent({ ...leads, clientLink: link }), await sent({ ...leads, clientLink: { ...link, linkId: "link-2" } }),
    await sent({ ...leads, clientLink: { ...link, own: { [second.key]: "link-2" } } })];
  expect([one, other, own].map(item => item.links)).toEqual([["link-1", "link-1"], ["link-2", "link-2"], ["link-1", "link-2"]]);
  expect(new Set([plain, one, other, own].map(item => item.print)).size).toBe(4);
  // An ordinary sale, another client and "no link" are the same sale as without the choice.
  expect(await sent({ clientLink: link })).toEqual(await sent());
  for (const clientLink of [{ ...link, advertiserId: "client-2" }, { ...link, linkId: "", label: "" }]) expect(await sent({ ...leads, clientLink })).toEqual(plain);
});
