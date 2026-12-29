import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, configure, fireEvent, screen, waitFor } from "@testing-library/react";
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/http/api-client";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdSalesCheckoutDialogs } from "./ad-sales-checkout-dialogs";
import { useAdSaleCheckout } from "./use-ad-sale-window";

configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });

type Draft = { id: string; title?: string | null; createdAt: string; updatedAt: string; payload: Record<string, unknown> };
type Sent = { payment: { idempotencyKey: string; amount: number }; advertiserTelegram?: string; rejectReplay?: boolean; placements: { telegramChannelId: string; scheduledAt: string }[] };
/** What both windows talk to: the drafts of the workspace and the deals by their key. */
const server = vi.hoisted(() => ({ drafts: [] as unknown[], deals: new Map<string, unknown>(), loseAnswers: false, refuse: false }));
const drafts = () => server.drafts as Draft[], deals = () => server.deals as Map<string, { id: string; sent: Sent }>;

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "workspace-1", role: "owner" } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({}) }));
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

const answer = (config: InternalAxiosRequestConfig, status: number, data: object): AxiosResponse => ({ config, status, data, statusText: "", headers: {} });
const refuse = (config: InternalAxiosRequestConfig, status: number, data: object): never => {
  throw new AxiosError("Refused", undefined, config, null, answer(config, status, data));
};
/** Records the deal under its key first, as the API does, and only then answers or loses the answer. */
const checkout = vi.fn(async (config: InternalAxiosRequestConfig) => {
  const sent = JSON.parse(String(config.data)) as Sent, key = sent.payment.idempotencyKey, known = deals().get(key);
  if (server.refuse) return refuse(config, 400, { code: "BAD_REQUEST", message: "The slot is taken" });
  if (known && sent.rejectReplay) return refuse(config, 409, { code: "AD_SALE_CHECKOUT_KEY_USED", message: "Key used" });
  const deal = known ?? { id: `sale-${deals().size + 1}`, sent };
  deals().set(key, deal);
  if (server.loseAnswers) throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config);
  return answer(config, 202, { sale: { id: deal.id, placements: [] }, job: null });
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
function openTab(design: "classic" | "v2", slot = false, newSession = true) {
  if (newSession) sessionStorage.clear();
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

const adapter = api.defaults.adapter;
beforeEach(() => {
  localStorage.clear(); localStorage.setItem("selected-workspace-id", "workspace-1");
  server.drafts = []; server.deals.clear(); server.loseAnswers = false; server.refuse = false;
  checkout.mockClear(); api.defaults.adapter = checkout;
  vi.useFakeTimers({ toFake: ["Date", "performance"] }); vi.setSystemTime(new Date("2026-06-15T10:00:00.000Z"));
});
afterEach(() => { vi.useRealTimers(); api.defaults.adapter = adapter; });

const type = async (client: string) => { fireEvent.change(await screen.findByRole("textbox", { name: "Telegram username" }), { target: { value: client } }); };
/** The server records the sale, and its answer does not come. */
async function loseAnswer() {
  const before = deals().size;
  server.loseAnswers = true;
  await press("Create sale");
  await waitFor(() => expect(deals().size).toBe(before + 1));
  await screen.findByRole("link", { name: /View sales/i });
  server.loseAnswers = false;
}
async function sendFromClassic(client: string) { await type(client); await loseAnswer(); }
/** Goes through the questions of the step window and records the sale. */
async function recordInSteps() {
  await screen.findByRole("heading", { name: "When and for how long?" });
  for (const question of ["How much is it?", "Where is the post?", "Review"]) {
    await press(/^Next/);
    await screen.findByRole("heading", { name: question });
  }
  await press("Record the sale");
}
const local = () => (JSON.parse(localStorage.getItem("telegram-ad-sales:draft:workspace-1") ?? "{}") as { drafts?: { id: string; form: { advertiserContact: string; checkoutKey?: string } }[] }).drafts ?? [];
const sold = () => [...deals().values()].map(deal => deal.sent.advertiserTelegram).sort();
/** The step window has asked about the key and says that the deal is there, without a second one. */
const saidRecorded = async () => { expect(await screen.findAllByText(/already recorded/)).not.toHaveLength(0); };

it("does not record a second sale when a lost classic submission is continued in another classic tab", async () => {
  const first = openTab("classic", true);
  await sendFromClassic("@newclient");
  first.unmount();
  openTab("classic");
  await press(/Continue draft/);
  await press("Create sale");
  await waitFor(() => expect(checkout).toHaveBeenCalledTimes(2));
  expect(sold()).toEqual(["@newclient"]);
});

it("keeps a key written by another tab while the same draft is already open", async () => {
  const first = openTab("classic", true);
  await type("@same");
  await waitFor(() => expect(local()).toHaveLength(1));
  first.unmount();
  openTab("classic", true);
  await press("Continue draft @same");
  const storageKey = "telegram-ad-sales:draft:workspace-1";
  const saved = JSON.parse(localStorage.getItem(storageKey)!);
  saved.drafts[0].form.checkoutKey = "other-tab-key";
  localStorage.setItem(storageKey, JSON.stringify(saved));
  server.deals.set("other-tab-key", { id: "sale-1", sent: { advertiserTelegram: "@same", placements: [] } });
  await type("@same_changed");
  await waitFor(() => expect(local()[0].form.advertiserContact).toBe("@same_changed"));
  expect(local()[0].form.checkoutKey).toBe("other-tab-key");
  await press("Create sale");
  await screen.findByRole("button", { name: "Start a different sale" });
  expect(deals().size).toBe(1);
});

it("lets the seller start another sale when the server refuses a previously used key", async () => {
  const first = openTab("classic", true);
  await sendFromClassic("@first");
  first.unmount();
  openTab("classic", true);
  await press(/Continue draft/);
  await press("Create sale");
  await screen.findByRole("button", { name: "Start a different sale" });
  expect(sold()).toEqual(["@first"]);
  await press("Start a different sale");
  await type("@second");
  await press("Create sale");
  await waitFor(() => expect(sold()).toEqual(["@first", "@second"]));
});

it("does not give a new draft the key of a different draft after a refusal", async () => {
  const first = openTab("classic", true);
  await sendFromClassic("@first");
  first.unmount();
  openTab("classic", true);
  await press("Continue draft @first");
  server.refuse = true;
  await press("Create sale");
  expect(await screen.findAllByText("The slot is taken")).not.toHaveLength(0);
  server.refuse = false;
  fireEvent.click(screen.getByRole("button", { name: "Back to saved drafts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
  await type("@second");
  await press("Create sale");
  await waitFor(() => expect(sold()).toEqual(["@first", "@second"]));
});

it("does not reuse a refused draft key after the window is reopened in the same tab", async () => {
  const first = openTab("classic", true);
  await sendFromClassic("@first");
  first.unmount();
  server.deals.clear();
  const second = openTab("classic", true);
  await press("Continue draft @first");
  server.refuse = true;
  await press("Create sale");
  expect(await screen.findAllByText("The slot is taken")).not.toHaveLength(0);
  second.unmount();
  server.refuse = false;
  openTab("classic", true, false);
  await press("Create new");
  await type("@second");
  await press("Create sale");
  await waitFor(() => expect(sold()).toEqual(["@second"]));
  expect([...deals().keys()][0]).not.toBe(local()[0].form.checkoutKey);
});

it.each(["after «Save draft»", "without «Save draft»"])("records a sale once when the classic window lost its answer and the draft is sent from the new window of another tab %s", async how => {
  const first = openTab("classic", true);
  await sendFromClassic("@newclient");
  if (how === "after «Save draft»") {
    await press("Save draft");
    await waitFor(() => expect(drafts()).toHaveLength(1));
    expect([...deals().keys()]).toEqual([drafts()[0].payload.checkoutKey]);
    first.unmount();
    // A device that has only what the workspace keeps.
    localStorage.removeItem("telegram-ad-sales:draft:workspace-1");
    openTab("v2");
    await press(/Saved drafts/);
  } else { first.unmount(); openTab("v2"); }
  await press(/Continue draft/);
  await recordInSteps();
  await saidRecorded();
  expect(sold()).toEqual(["@newclient"]);
});

it("records the sale of a draft once although another sale was saved over it and sent in another tab", async () => {
  // Sale A is kept in the workspace without a key, as the classic window saves it.
  const seeded = openTab("classic", true);
  await type("@sale_a");
  await press("Save draft");
  await waitFor(() => expect(drafts()[0]?.payload.advertiserContact).toBe("@sale_a"));
  expect(drafts()[0].payload.checkoutKey).toBeUndefined();
  seeded.unmount(); localStorage.removeItem("telegram-ad-sales:draft:workspace-1");
  const a = structuredClone(drafts());
  // Sale B was sent from the new window and saved over it.
  localStorage.setItem("telegram-ad-sale:sent-attempts:workspace-1", JSON.stringify([{ key: "key-b", draftIds: ["local-b", "saved-1"], sent: "b", contact: "@sale_b", at: Date.now() }]));
  server.deals.set("key-b", { id: "sale-b", sent: { advertiserTelegram: "@sale_b", placements: [] } });
  // The classic window has read the draft before that.
  server.drafts = a;
  const classic = openTab("classic");
  await press(/saved drafts/i);
  await press(/Continue draft/);
  await loseAnswer();
  await press("Save draft");
  const key = [...deals().keys()].at(-1);
  await waitFor(() => expect(drafts()[0].payload.checkoutKey).toBe(key));
  classic.unmount();
  openTab("v2");
  await press(/Continue draft/);
  await recordInSteps();
  await saidRecorded();
  expect(sold()).toEqual(["@sale_a", "@sale_b"]);
});

it("records another sale after a lost answer as a second one", async () => {
  const first = openTab("classic", true);
  await sendFromClassic("@first");
  await press("Start a different sale");
  await type("@second");
  await waitFor(() => expect(local().map(draft => [draft.form.advertiserContact, draft.form.checkoutKey]).sort()).toEqual([["@first", [...deals().keys()][0]], ["@second", undefined]]));
  first.unmount();
  openTab("v2");
  await press(/Continue draft @second/);
  await recordInSteps();
  await waitFor(() => expect(sold()).toEqual(["@first", "@second"]));
});

it("leaves the draft as it was when the server refused the sale", async () => {
  openTab("classic", true);
  await type("@newclient");
  server.refuse = true;
  await press("Create sale");
  expect(await screen.findAllByText("The slot is taken")).not.toHaveLength(0);
  await waitFor(() => expect(local().map(draft => draft.form.checkoutKey)).toEqual([undefined]));
  await press("Save draft");
  await waitFor(() => expect(drafts()).toHaveLength(1));
  expect(drafts()[0].payload.checkoutKey).toBeUndefined();
});

it.each(["is lost", "is a refusal"])("keeps the key with the draft that was sent when another one is on the screen by the time the answer %s", async answer => {
  const seeded = openTab("classic", true);
  await type("@sent_sale");
  await waitFor(() => expect(screen.getByRole("button", { name: "Create sale" })).toBeEnabled());
  await waitFor(() => expect(local()).toHaveLength(1));
  seeded.unmount();
  openTab("classic", true);
  await press("Continue draft @sent_sale");
  let go!: () => void;
  const held = new Promise<void>(resolve => { go = resolve; }), answerNow = checkout.getMockImplementation()!;
  checkout.mockImplementationOnce(async (...request) => { await held; return answerNow(...request); });
  await press("Create sale");
  await waitFor(() => expect(checkout).toHaveBeenCalled());
  const key = (JSON.parse(String(checkout.mock.calls[0][0].data)) as Sent).payment.idempotencyKey;
  // The tab may be closed right now, so the draft has the key already.
  await waitFor(() => expect(local().map(draft => draft.form.checkoutKey)).toEqual([key]));
  fireEvent.click(screen.getByRole("button", { name: "Back to saved drafts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
  await type("@other_sale");
  if (answer === "is lost") server.loseAnswers = true; else server.refuse = true;
  await act(async () => { go(); await new Promise(resolve => setTimeout(resolve, 50)); });
  await waitFor(() => expect(local().map(draft => [draft.form.advertiserContact, draft.form.checkoutKey]).sort()).toEqual([["@other_sale", undefined], ["@sent_sale", answer === "is lost" ? key : undefined]]));
});

it.each(["refused", "recorded"])("leaves no draft of a form nobody answered when its sale is %s", async outcome => {
  openTab("classic", true);
  server.refuse = outcome === "refused";
  await press("Create sale");
  await waitFor(() => expect(checkout).toHaveBeenCalled());
  if (server.refuse) expect(await screen.findAllByText("The slot is taken")).not.toHaveLength(0);
  else await waitFor(() => expect(deals().size).toBe(1));
  await waitFor(() => expect(local()).toEqual([]));
});

it("removes an unanswered form after refusal even when another draft is open", async () => {
  const seeded = openTab("classic", true);
  await type("@earlier");
  await waitFor(() => expect(local()).toHaveLength(1));
  seeded.unmount();
  openTab("classic", true);
  await press("Continue draft @earlier");
  fireEvent.click(screen.getByRole("button", { name: "Back to saved drafts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
  let go!: () => void;
  const held = new Promise<void>(resolve => { go = resolve; }), answerNow = checkout.getMockImplementation()!;
  checkout.mockImplementationOnce(async (...request) => { await held; return answerNow(...request); });
  await press("Create sale");
  await waitFor(() => expect(local()).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: "Back to saved drafts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
  await type("@other_sale");
  server.refuse = true;
  await act(async () => { go(); await new Promise(resolve => setTimeout(resolve, 50)); });
  await waitFor(() => expect(local().map(draft => draft.form.advertiserContact).sort()).toEqual(["@earlier", "@other_sale"]));
});

it("removes the draft and its copy when the sale is recorded", async () => {
  openTab("classic", true);
  await type("@newclient");
  await press("Save draft");
  await waitFor(() => expect(local().map(draft => draft.id)).toEqual(["saved-1"]));
  await press("Create sale");
  await waitFor(() => expect(sold()).toEqual(["@newclient"]));
  await waitFor(() => expect([drafts(), local()]).toEqual([[], []]));
});
