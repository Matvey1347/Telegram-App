import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, configure, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdSalesCheckoutDialogs } from "./ad-sales-checkout-dialogs";
import { useAdSaleCheckout } from "./use-ad-sale-window";

configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });

type Draft = { id: string; title?: string | null; createdAt: string; updatedAt: string; payload: Record<string, unknown> };
type Sent = { payment: { idempotencyKey: string; amount: number }; advertiserTelegram?: string; rejectReplay?: boolean; placements: { telegramChannelId: string; scheduledAt: string }[] };
/** What both windows talk to: the drafts of the workspace and the deals by their key. */
const server = vi.hoisted(() => ({ drafts: [] as unknown[], deals: new Map<string, unknown>(), loseAnswers: false }));
const drafts = () => server.drafts as Draft[], deals = () => server.deals as Map<string, { id: string; sent: Sent }>;

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "workspace-1", role: "owner" } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async original => {
  const real = await original<typeof import("@/lib/api")>();
  const now = "2026-06-15T10:00:00.000Z";
  return { ...real,
    workspaceMembersApi: { select: async () => [{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }] },
    telegramPublicationSchedulesApi: { occurrencesByChannels: async () => ({ "channel-1": [{ slotId: "a", kind: "AD", state: "AVAILABLE", time: "14:00", timezone: "UTC", scheduledAt: "2026-06-16T14:00:00.000Z" }] }) },
    // The request of the sale itself is the real one: it is what keeps the key in the tab.
    telegramAdSalesApi: { ...real.telegramAdSalesApi,
      listAdvertisers: async () => ({ items: [] }), searchAdvertisers: async () => [],
      listProductsByChannels: async () => ({ "channel-1": [{ id: "a-24", name: "1/24", currency: "UAH", defaultPricingMode: "CPM", defaultCpm: "100", minimumPrice: "100", estimatedViews: 100, estimatedPrice: "100" }] }),
      previewQuotes: async ({ requests }: { requests: { requestId: string }[] }) => ({ items: requests.map(({ requestId }) => ({ requestId, quote: { expectedViews: 100, targetCpm: "100", recommendedPrice: "100", minimumPrice: "100", warnings: [] } })) }),
      listDrafts: async () => structuredClone(server.drafts),
      // One draft per author, as on the server.
      createDraft: async (draft: object) => (server.drafts = [{ id: "saved-1", createdAt: now, updatedAt: now, ...structuredClone(draft) }])[0],
      updateDraft: async (id: string, draft: object) => (server.drafts = [{ id, createdAt: now, updatedAt: now, ...structuredClone(draft) }])[0],
      deleteDraft: async () => { server.drafts = []; },
      findCheckoutAttempt: async (key: string) => {
        const deal = deals().get(key);
        return deal ? { recorded: true, saleId: deal.id, placements: deal.sent.placements.map(({ telegramChannelId, scheduledAt }) => ({ channelId: telegramChannelId, scheduledAt, postReady: false })) } : { recorded: false, saleId: null };
      },
    } };
});

/** Records the deal under its key first, as the API does, and only then answers or loses the answer. */
const checkout = vi.fn(async (_url: unknown, options?: RequestInit) => {
  const sent = JSON.parse(String(options?.body)) as Sent, key = sent.payment.idempotencyKey, known = deals().get(key);
  if (known && sent.rejectReplay) return new Response(JSON.stringify({ code: "AD_SALE_CHECKOUT_KEY_USED", message: "Key used" }), { status: 409 });
  const deal = known ?? { id: `sale-${deals().size + 1}`, sent };
  deals().set(key, deal);
  if (server.loseAnswers) throw new TypeError("Failed to fetch");
  return new Response(`${JSON.stringify({ type: "complete", result: { sale: { id: deal.id, placements: [] }, failures: [], summary: { successful: 1, failed: 0, skipped: 0 } } })}\n`);
});

const seed = { channelId: "channel-1", scheduledAt: "2026-06-16T14:00:00.000Z", time: "14:00" } as never;
function Page({ onClose, slot }: { onClose: () => void; slot: boolean }) {
  const { submitAdSale, submitting } = useAdSaleCheckout(null);
  return <AdSalesCheckoutDialogs adSaleModalOpen setAdSaleModalOpen={onClose} accounts={[{ id: "account-1", name: "Main", currency: "UAH", isActive: true }] as never}
    channels={[{ id: "channel-1", title: "City", currentSubscribersCount: 1200 }] as never} networks={[]}
    productsByChannelId={{ "channel-1": [{ id: "a-24", name: "1/24", currency: "UAH", defaultPricingMode: "CPM", defaultCpm: "100", minimumPrice: "100", estimatedViews: 100, estimatedPrice: "100" }] } as never}
    settings={{ primaryCurrency: "UAH" }} workspaceTimezone="UTC" adSaleSeedSlot={slot ? seed : null} submitAdSale={submitAdSale} submitting={submitting} />;
}
/** A tab of its own: the drafts of the browser are shared, the session is not. */
function openTab(design: "classic" | "v2", slot = false) {
  sessionStorage.clear();
  const onClose = vi.fn(), client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = renderWithI18n(<AppearanceProvider initialAppearance={{ design, theme: "light" }}><QueryClientProvider client={client}><Page onClose={onClose} slot={slot} /></QueryClientProvider></AppearanceProvider>);
  return { ...view, onClose };
}
const press = async (name: string | RegExp) => {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  vi.advanceTimersByTime(400);
  await act(async () => { fireEvent.click(button); });
  vi.advanceTimersByTime(400);
};

beforeEach(() => {
  localStorage.clear(); localStorage.setItem("selected-workspace-id", "workspace-1");
  server.drafts = []; server.deals.clear(); server.loseAnswers = false;
  checkout.mockClear(); vi.stubGlobal("fetch", checkout);
  vi.useFakeTimers({ toFake: ["Date", "performance"] }); vi.setSystemTime(new Date("2026-06-15T10:00:00.000Z"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function sendFromClassic(client: string) {
  fireEvent.change(await screen.findByRole("textbox", { name: "Telegram username" }), { target: { value: client } });
  server.loseAnswers = true;
  await press("Create sale");
  await waitFor(() => expect(deals().size).toBe(1));
  await screen.findByRole("link", { name: /View sales/i });
  server.loseAnswers = false;
}
/** Goes through the questions of the step window and records the sale. */
async function recordInSteps() {
  for (const question of ["How much is it?", "Where is the post?", "Review"]) {
    await press(/^Next/);
    await screen.findByRole("heading", { name: question });
  }
  await press("Record the sale");
}

it.each(["the saved draft", "its copy in this browser"])("records a sale once when the classic window lost its answer and %s is sent from the new window of another tab", async which => {
  const first = openTab("classic", true);
  await sendFromClassic("@newclient");
  await press("Save draft");
  await waitFor(() => expect(drafts()).toHaveLength(1));
  first.unmount();

  const second = openTab("v2");
  if (which === "the saved draft") {
    await press("Create new");
    await press(/Saved drafts/);
    const rows = await screen.findAllByRole("button", { name: /Continue draft/ });
    await act(async () => { fireEvent.click(rows.at(-1)!); });
  } else await press(/Continue draft/);
  await screen.findByRole("heading", { name: "When and for how long?" });
  await recordInSteps();
  await waitFor(() => expect(checkout.mock.calls.length > 1 || second.onClose.mock.calls.length > 0 || screen.queryByRole("alert") !== null).toBe(true));
  expect([...deals().values()].map(deal => [deal.sent.advertiserTelegram, deal.sent.placements[0].scheduledAt])).toEqual([["@newclient", "2026-06-16T14:00:00.000Z"]]);
});
