import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CreateSlot } from "@/hooks/use-create-request";
import { BackgroundModalMount, BackgroundModalProvider } from "@/providers/background-modal-provider";
import "@/components/ui/v2/dialog-test";
import type { CreateCrossPromotionPlanPayload, CrossPromotionPlan, CrossPromotionPlanKind } from "@telegram-system/shared";
import { adCampaignsApi, authApi, promosApi, telegramAdSalesApi, telegramPublicationSchedulesApi, telegramSystemBotApi, type TelegramChannel, type TelegramChannelNetworkOption } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { renderWithI18n } from "@/test/render-with-i18n";
import { selectedWorkspaceDraftScope, workspaceModalDraftStorageKey } from "@/lib/workspace-modal-drafts";
import { CrossPromotionPlanModal } from "../../cross-promotion-plan-modal";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { promotionDraftNamespace } from "../../promotion-draft-namespace";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
const links = vi.hoisted(() => ({ initial: vi.fn(), all: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<object>(), getTelegramChannelInitialInviteLink: links.initial, getAllTelegramChannelInviteLinks: links.all,
}));

const channels = ["a", "b", "c"].map((id) => ({ id, title: `Channel ${id}`, adminLinks: [{}] }) as unknown as TelegramChannel);
const last = {
  id: "last", kind: "DIRECT_MUTUAL", status: "COMPLETED", title: "Partner One · 1/12", scheduledAt: "2026-12-01T11:00:00.000Z", publisherChannelIds: ["a", "gone"],
  advertiser: { id: "crm", displayName: "Partner One", telegramUsername: "@partner_one", photoUrl: null }, targets: [{ telegramChannelId: "b", promoId: "p-b", inviteLinkId: "old" }],
  publicationPost: { publisherPlacements: [{ telegramChannelId: "a", telegramAdProductId: "a-148", scheduledAt: "2026-12-01T11:00:00.000Z" }] },
} as unknown as CrossPromotionPlan;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(performance, "now").mockImplementation(() => clock += 1000);
  vi.spyOn(authApi, "me").mockResolvedValue({ workspace: { timezone: "Europe/Warsaw" }, user: {} } as Awaited<ReturnType<typeof authApi.me>>);
  vi.spyOn(telegramSystemBotApi, "connection").mockResolvedValue({ connected: false } as Awaited<ReturnType<typeof telegramSystemBotApi.connection>>);
  vi.spyOn(telegramAdSalesApi, "searchAdvertisers").mockResolvedValue([]);
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [{ id: "client", displayName: "Known Client", telegramUsername: "@known_client", photoUrl: null }] } as never);
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockImplementation(async (ids) => Object.fromEntries(ids.map((id) =>
    [id, [{ id: `${id}-124`, name: "1/24", deleteAfterHours: 24 }, { id: `${id}-148`, name: "1/48", deleteAfterHours: 48 }]])) as never);
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({});
  vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([last]);
  vi.spyOn(promosApi, "listPage").mockImplementation(async ({ telegramChannelId: id, archived } = {}) => (
    { items: archived ? [] : [{ id: `p-${id}`, title: `Promo ${id}`, text: `Read ${id}`, status: "active" }], pagination: { hasNextPage: false, totalPages: 1 } }) as never);
  vi.spyOn(promosApi, "get").mockImplementation(async (id) => ({ id, title: id, text: `Read ${id}`, imageUrls: [], buttonRows: [] }) as never);
  links.initial.mockImplementation(async (id: string, selectedId?: string) => [
    { id: `l-${id}`, name: `Link ${id}`, url: `https://t.me/+${id}`, telegramChannelId: id, isDefaultForChannel: true },
    ...(selectedId === `other-${id}` ? [{ id: selectedId, name: `Other ${id}`, url: `https://t.me/+other-${id}`, telegramChannelId: id }] : []),
  ]);
  links.all.mockImplementation(async (id: string) => [
    { id: `l-${id}`, name: `Link ${id}`, url: `https://t.me/+${id}`, telegramChannelId: id },
    { id: `other-${id}`, name: `Other ${id}`, url: `https://t.me/+other-${id}`, telegramChannelId: id },
  ]);
});
let clock = 0;
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function open(kind: CrossPromotionPlanKind, initial: CrossPromotionPlan | null = null, hosted = false, networks: TelegramChannelNetworkOption[] = [], slot?: CreateSlot, networkOptionsState?: "refreshing" | "unavailable") {
  const spies = {
    onSubmit: vi.fn<(payload: CreateCrossPromotionPlanPayload) => Promise<unknown>>().mockResolvedValue({}),
    onSaveDraft: vi.fn().mockResolvedValue({}), onClose: vi.fn(), onKind: vi.fn(),
    onUpdateDetails: vi.fn().mockResolvedValue({}),
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const window = (state: typeof networkOptionsState, options: TelegramChannelNetworkOption[]) => {
    const modal = <CrossPromotionPlanModal open kind={kind} initial={initial} mode={initial ? "edit" : "create"}
      channels={channels} networks={options} networkOptionsState={state} slot={slot} loading={false} saving={false} {...spies} />;
    return <QueryClientProvider client={client}>
      {hosted ? <BackgroundModalProvider><BackgroundModalMount id="workspace-a:vp" open onClose={spies.onClose}>
        {modal}
      </BackgroundModalMount></BackgroundModalProvider> : modal}
    </QueryClientProvider>;
  };
  const rendered = renderWithI18n(window(networkOptionsState, networks));
  return { ...spies, unmount: rendered.unmount, refreshNetworks: (options: TelegramChannelNetworkOption[]) => rendered.rerender(window(undefined, options)) };
}
const next = (user: UserEvent, name: RegExp | string = "Next") => user.click(screen.getByRole("button", { name }));
/** My channels of the partner post are picked in their own dialog on the last step. */
async function chooseMine(user: UserEvent, id: string) {
  await user.click(screen.getByRole("button", { name: /Choose my channels/ }));
  await user.click(screen.getByRole("checkbox", { name: new RegExp(`Channel ${id}`) }));
  await user.click(screen.getByRole("button", { name: "Done" }));
}
/** One promo the partner publishes: my channel, then its ready promo; the default link arrives by itself. */
async function addPromo(user: UserEvent, id: string) {
  await user.click(screen.getByRole("button", { name: /Add a promo/ }));
  await user.click(screen.getByRole("button", { name: `Channel ${id}` }));
  await user.click(await screen.findByRole("radio", { name: `Promo ${id}` }));
  expect(await screen.findByText(`https://t.me/+${id}`)).toBeVisible();
}
/** Opens the post of the only publication. */
const openPost = (user: UserEvent) => user.click(screen.getByRole("button", { name: /^Add the post for this placement/ }));
const localDay = (at: string | number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Europe/Warsaw" });

it("opens an existing scheduled promotion on the review rather than the old editor", async () => {
  const plan = {...last, status:"SCHEDULED" as const, partnerChannelIds:[], placementPostIds:[],
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{...emptyCrossPromotionPost(),...last.publicationPost}};
  const { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL", plan);
  expect(await screen.findByRole("heading",{name:"Review"})).toBeVisible();
  expect(screen.getByRole("button",{name:"Save changes"})).toBeVisible();
  expect(onSubmit).not.toHaveBeenCalled();
  expect(onSaveDraft).not.toHaveBeenCalled();
});

it("shows the partner post found for an existing mutual promotion", async () => {
  vi.spyOn(adCampaignsApi, "planPlacements").mockResolvedValue({ items: [{ id: "observation", source: "SEARCH", observedChannelTgId: "-100123", observedChannelUsername: "partner", observedChannelTitle: "Partner channel", observedMessageId: 42, messageDate: "2026-12-10T12:00:00Z", lastObservedAt: "2026-12-11T12:00:00Z", availability: "AVAILABLE" }], pagination: { page: 1, pageSize: 10, totalItems: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false }, coverage: "UNKNOWN" } as never);
  const plan = { ...last, status: "SCHEDULED" as const, partnerChannelIds: [], placementPostIds: [], baselineTargetCounters: [], baselinePublisherSubscribers: [], targetResults: [], publisherResults: [], partnerResults: [], publicationPost: { ...emptyCrossPromotionPost(), ...last.publicationPost } };
  open("DIRECT_MUTUAL", plan);
  const link = await screen.findByRole("link", { name: "Partner channel" });
  expect(link).toHaveAttribute("href", "https://t.me/partner/42");
  expect(screen.getByText("Where it was published")).toBeVisible();
});

it("opens an older promotion whose stored post has no text or media fields", async () => {
  const plan = {...last, status:"SCHEDULED" as const, publisherChannelIds:["a"], partnerChannelIds:[], placementPostIds:[], targets:[],
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{} as CrossPromotionPlan["publicationPost"]};
  const {onUpdateDetails,onSubmit} = open("DIRECT_MUTUAL",plan);
  expect(await screen.findByRole("heading",{name:"Review"})).toBeVisible();
  expect(await screen.findByText(/Dec 1/)).toBeVisible();
  expect(screen.queryByText(/saved as a draft/i)).toBeNull();
  await userEvent.click(screen.getByRole("button",{name:"Save changes"}));
  await waitFor(()=>expect(onUpdateDetails).toHaveBeenCalledOnce());
  expect(onSubmit).not.toHaveBeenCalled();
});

it("updates an existing promotion without creating another draft or scheduling it again", async () => {
  const plan = {...last, status:"SCHEDULED" as const, publisherChannelIds:["a"], partnerChannelIds:[], placementPostIds:[],
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{...emptyCrossPromotionPost(),...last.publicationPost}};
  const {onUpdateDetails,onSubmit,onSaveDraft} = open("DIRECT_MUTUAL",plan);
  await act(async () => {});
  await userEvent.click(await screen.findByRole("button",{name:"Save changes"}));
  await waitFor(()=>expect(onUpdateDetails).toHaveBeenCalledOnce());
  expect(onSubmit).not.toHaveBeenCalled();
  expect(onSaveDraft).not.toHaveBeenCalled();
});

it("keeps the existing promotion open when updating its details fails", async () => {
  const plan = {...last, status:"SCHEDULED" as const, publisherChannelIds:["a"], partnerChannelIds:[], placementPostIds:[],
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{...emptyCrossPromotionPost(),...last.publicationPost}};
  const {onUpdateDetails,onClose} = open("DIRECT_MUTUAL",plan);
  onUpdateDetails.mockRejectedValue(new Error("Update failed"));
  await act(async () => {});
  await userEvent.click(await screen.findByRole("button",{name:"Save changes"}));
  await waitFor(()=>expect(onUpdateDetails).toHaveBeenCalledOnce());
  await waitFor(()=>expect(screen.getAllByRole("alert").some(alert=>alert.textContent?.includes("Update failed"))).toBe(true));
  expect(onClose).not.toHaveBeenCalled();
});

it("edits the partner of an existing promotion through the review and saves it", async () => {
  const plan = {...last, status:"SCHEDULED" as const, publisherChannelIds:["a"], partnerChannelIds:[], placementPostIds:[],
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{...emptyCrossPromotionPost(),...last.publicationPost}};
  const {onUpdateDetails,onSubmit} = open("DIRECT_MUTUAL",plan);
  const user = userEvent.setup();
  await act(async () => {});
  await user.click(await screen.findByRole("button",{name:"Edit Mutual promotion"}));
  const partner = await screen.findByLabelText("Partner");
  await user.clear(partner);
  expect(screen.queryByRole("button",{name:/Repeat the last promotion/})).toBeNull();
  await user.type(partner,"@new_partner");
  await user.click(screen.getByRole("button",{name:"Done"}));
  await user.click(screen.getByRole("button",{name:"Save changes"}));
  await waitFor(()=>expect(onUpdateDetails).toHaveBeenCalledWith(expect.objectContaining({partnerTelegramUsername:"@new_partner"})));
  expect(onSubmit).not.toHaveBeenCalled();
});

it("keeps an interrupted promotion read-only while Telegram reconciliation is pending", async () => {
  const plan = {...last, status:"SCHEDULED" as const, additionInterrupted:true, publisherChannelIds:["a"], partnerChannelIds:[], placementPostIds:[],
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{...emptyCrossPromotionPost(),...last.publicationPost}};
  const {onUpdateDetails,onSubmit} = open("DIRECT_MUTUAL",plan);
  expect(await screen.findByRole("alert")).toHaveTextContent("wait for reconciliation");
  expect(screen.getByRole("button",{name:"Save changes"})).toBeDisabled();
  expect(onSubmit).not.toHaveBeenCalled();
  expect(onUpdateDetails).not.toHaveBeenCalled();
});

it("does not overwrite a draft while its publication job is active", async () => {
  const plan = {...last, status:"DRAFT" as const, publisherChannelIds:["a"], partnerChannelIds:[], placementPostIds:[],
    activeJob:{id:"job",kind:"cross_promotion.schedule" as const,status:"RUNNING" as const,progress:{phase:"CREATING_POSTS" as const,completed:1,total:3,failed:0}},
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{...emptyCrossPromotionPost(),...last.publicationPost}};
  const {onSaveDraft,onSubmit} = open("DIRECT_MUTUAL",plan);
  expect(await screen.findByRole("alert")).toHaveTextContent("cannot be edited");
  expect(screen.getByRole("button",{name:"Save changes"})).toBeDisabled();
  expect(onSaveDraft).not.toHaveBeenCalled();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("does not add defaults to an existing promotion simply by opening and saving it", async () => {
  const plan = {...last, status:"SCHEDULED" as const, publisherChannelIds:["a"], partnerChannelIds:[], placementPostIds:[],
    targets:[{telegramChannelId:"b",promoId:"",inviteLinkId:""}],
    baselineTargetCounters:[], baselinePublisherSubscribers:[], targetResults:[], publisherResults:[], partnerResults:[],
    publicationPost:{...emptyCrossPromotionPost(),...last.publicationPost}};
  const {onUpdateDetails,onSubmit} = open("DIRECT_MUTUAL",plan);
  await waitFor(()=>expect(links.initial).toHaveBeenCalled());
  await act(async () => {});
  await userEvent.click(screen.getByRole("button",{name:"Save changes"}));
  await waitFor(()=>expect(onUpdateDetails).toHaveBeenCalledOnce());
  expect(onUpdateDetails.mock.calls[0][0]).not.toHaveProperty("targets");
  expect(onSubmit).not.toHaveBeenCalled();
});

it("starts a new mutual promotion with the available channels of the default network", async () => {
  const user = userEvent.setup();
  const { refreshNetworks } = open("DIRECT_MUTUAL", null, false, [
    { id: "stale", name: "Stale", isDefaultForVp: true, channels: [{ id: "c" }] },
  ], undefined, "refreshing");
  expect(screen.queryByLabelText("Partner")).not.toBeInTheDocument();
  refreshNetworks([
    { id: "default", name: "Default", isDefaultForVp: true, channels: [{ id: "a" }, { id: "b" }, { id: "gone" }] },
  ]);
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "c");
  await next(user);
  await user.click(screen.getByRole("button", { name: /Change my channels/ }));
  expect(screen.getByRole("checkbox", { name: "Channel a" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Channel b" })).toBeChecked();
  expect(screen.queryByRole("checkbox", { name: "Channel gone" })).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "Channel a" }));
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: /Change my channels/ }));
  expect(screen.getByRole("checkbox", { name: "Channel a" })).not.toBeChecked();
});

it("keeps the publisher explicitly chosen in the calendar", async () => {
  const user = userEvent.setup();
  const networks = [{ id: "n", name: "Default", isDefaultForVp: true, channels: [{ id: "a" }, { id: "b" }] }];
  const { refreshNetworks } = open("DIRECT_MUTUAL", null, false, networks, { channelId: "c", at: "2030-01-11T11:00:00Z" }, "refreshing");
  refreshNetworks(networks);
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await user.click(screen.getByRole("button", { name: /Change my channels/ }));
  expect(screen.getByRole("checkbox", { name: "Channel c" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Channel a" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Channel b" })).not.toBeChecked();
});

it("grows the calendar channel to the default network it belongs to", async () => {
  const user = userEvent.setup();
  open("DIRECT_MUTUAL", null, false, [
    { id: "n", name: "Default", isDefaultForVp: true, channels: [{ id: "a" }, { id: "c" }] },
  ], { channelId: "c", at: "2030-01-11T11:00:00Z" });
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "b");
  await next(user);
  await user.click(screen.getByRole("button", { name: /Change my channels/ }));
  expect(screen.getByRole("checkbox", { name: "Channel a" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Channel c" })).toBeChecked();
});

it("keeps cached networks available without applying a stale default after a refresh fails", async () => {
  const user = userEvent.setup();
  open("DIRECT_MUTUAL", null, false, [
    { id: "n", name: "Cached network", isDefaultForVp: true, channels: [{ id: "a" }, { id: "b" }] },
  ], undefined, "unavailable");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "c");
  await next(user);
  await user.click(screen.getByRole("button", { name: /Choose my channels/ }));
  expect(screen.getByRole("checkbox", { name: "Channel a" })).not.toBeChecked();
  const cached = screen.getByRole("button", { name: /Cached network/ });
  await user.click(cached);
  expect(screen.getByRole("checkbox", { name: "Channel a" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Channel b" })).toBeChecked();
});

it("opens an editable legacy draft with an empty post and keeps its partner", async () => {
  const draft = { ...last, status: "DRAFT", placementPostIds: [], publisherResults: [], targetResults: [], publicationPost: {} } as unknown as CrossPromotionPlan;
  open("DIRECT_MUTUAL", draft);
  const partner = await screen.findByLabelText("Telegram username");
  await waitFor(() => expect(partner).toHaveValue("@partner_one"));
  expect(screen.getByRole("button", { name: "Write manually" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Review" })).not.toBeInTheDocument();
});

it("opens a saved server draft while the network options refresh", async () => {
  const publicationPost = {
    ...last.publicationPost,
    formDraft: {
      title: "", publisherIds: ["a"], partnerContact: "@saved_partner",
      date: "2030-01-11", time: "12:00", post: emptyCrossPromotionPost(),
    },
  };
  const draft: CrossPromotionPlan = { ...last, status: "DRAFT", placementPostIds: [], publicationPost };
  open("DIRECT_MUTUAL", draft, false, [
    { id: "n", name: "Cached network", isDefaultForVp: true, channels: [{ id: "b" }] },
  ], undefined, "refreshing");
  expect(await screen.findByRole("heading",{name:"Review"})).toBeVisible();
  await userEvent.click(screen.getByRole("button",{name:"Edit Mutual promotion"}));
  await waitFor(() => expect(screen.getByLabelText("Partner")).toHaveValue("@saved_partner"));
});

function openWhileNetworksLoad() {
  const savedAt = new Date().toISOString();
  localStorage.setItem(workspaceModalDraftStorageKey(promotionDraftNamespace("DIRECT_MUTUAL"), selectedWorkspaceDraftScope()), JSON.stringify({
    version: 3, drafts: [{ id: "saved", createdAt: savedAt, updatedAt: savedAt, schemaVersion: 1, form: {
      title: "Existing draft", publisherIds: ["c"], post: emptyCrossPromotionPost(),
    } }],
  }));
  const { refreshNetworks } = open("DIRECT_MUTUAL", null, false, [], undefined, "refreshing");
  return () => refreshNetworks([
    { id: "n", name: "Default", isDefaultForVp: true, channels: [{ id: "a" }, { id: "b" }] },
  ]);
}

it("offers local drafts before the networks finish refreshing", async () => {
  openWhileNetworksLoad();
  expect(await screen.findByRole("button", { name: /Continue draft/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "Create new" })).toBeVisible();
});

async function startNewWhileNetworksLoad(user: UserEvent) {
  const refresh = openWhileNetworksLoad();
  await user.click(await screen.findByRole("button", { name: "Create new" }));
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "c");
  await next(user);
  await user.click(screen.getByRole("button", { name: /Choose my channels/ }));
  return refresh;
}

it("applies the refreshed default after starting a clean draft from the picker", async () => {
  const refresh = await startNewWhileNetworksLoad(userEvent.setup());
  expect(screen.getByRole("checkbox", { name: "Channel a" })).not.toBeChecked();
  refresh();
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "Channel a" })).toBeChecked());
  expect(screen.getByRole("checkbox", { name: "Channel b" })).toBeChecked();
});

it("keeps a publisher choice that was manually cleared before the refresh finished", async () => {
  const user = userEvent.setup();
  const refresh = await startNewWhileNetworksLoad(user);
  const channel = screen.getByRole("checkbox", { name: "Channel c" });
  await user.click(channel);
  expect(channel).toBeChecked();
  await user.click(screen.getByRole("button", { name: "Clear" }));
  refresh();
  expect(screen.getByRole("button", { name: /Default/ })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "Channel a" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Channel b" })).not.toBeChecked();
  expect(channel).not.toBeChecked();
});

it("repeats the last promotion and starts only after explicitly deferring the own exit", async () => {
  const user = userEvent.setup(), { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL", null, false, [
    { id: "n", name: "Default", isDefaultForVp: true, channels: [{ id: "b" }, { id: "c" }] },
  ]);
  await user.click(await screen.findByRole("button", { name: /Repeat the last promotion/ }));
  // The copied partner, promo and channels stay behind: only the day and the post are asked again.
  expect(screen.getByRole("heading", { name: "What goes out on my side and when?" })).toBeVisible();
  expect(screen.getByText("Channel a")).toBeVisible();
  await waitFor(() => expect(screen.getByRole("button", { name: "1/48" })).toHaveAttribute("aria-pressed", "true"));
  await openPost(user);
  await user.click(screen.getByRole("radio", { name: /Add later/ }));
  await next(user);
  expect(screen.getByRole("heading", { name: "Review" })).toBeVisible();
  expect(await screen.findByText(/Link b/)).toBeVisible();
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSaveDraft).not.toHaveBeenCalled();
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    publisherChannelIds: ["a"], targets: [{ telegramChannelId: "b", promoId: "p-b", inviteLinkId: "l-b" }],
    pendingPlacements: [{ side: "MINE" }],
  });
});

it("refuses a partner that cannot be saved and schedules a complete promotion with the usual payload", async () => {
  const user = userEvent.setup(), { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "No Name");
  await next(user);
  expect(screen.getByRole("alert")).toHaveTextContent("enter an @username");
  await user.clear(screen.getByLabelText("Partner"));
  await user.type(screen.getByLabelText("Partner"), "@new_partner");
  await next(user);
  // Nothing asks where or when the partner publishes: the next question is what he advertises.
  expect(screen.getByRole("heading", { name: "What does the partner advertise?" })).toBeVisible();
  expect(screen.getByText("2 of 4")).toBeVisible();
  // No channel is advertised until its promo is added by hand.
  await next(user);
  expect(screen.getByRole("alert")).toHaveTextContent("Add at least one promo.");
  await addPromo(user, "a");
  await next(user);
  await next(user);
  expect(screen.getByRole("alert")).toHaveTextContent("Choose at least one channel.");
  await chooseMine(user, "a");
  await waitFor(() => expect(screen.getByRole("button", { name: "1/24" })).toHaveAttribute("aria-pressed", "true"));
  await openPost(user);
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  await next(user);
  expect(screen.getByRole("alert")).toHaveTextContent("Add a text or at least one picture.");
  await user.type(screen.getByPlaceholderText("Post text"), "Partner text");
  await next(user);
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSaveDraft).not.toHaveBeenCalled();
  const payload = onSubmit.mock.calls[0][0], placement = payload.publicationPost.publisherPublications![0].placements[0];
  expect(payload).toMatchObject({
    kind: "DIRECT_MUTUAL", partnerTelegramUsername: "@new_partner", publisherChannelIds: ["a"],
    targets: [{ telegramChannelId: "a", promoId: "p-a", inviteLinkId: "l-a" }],
    publicationPost: { text: "Partner text", partnerPostSource: "PROMO", partnerPublications: [{ post: { text: expect.stringContaining("Read p-a") } }] },
  });
  // Nothing is planned on the partner side: their post is seen only when somebody arrives.
  expect(payload.publicationPost.partnerPlacements).toEqual([]);
  expect(payload.publicationPost.partnerPublications![0].placements).toEqual([]);
  expect(placement).toMatchObject({ telegramChannelId: "a", telegramAdProductId: "a-124" });
  expect(payload.publicationPost.publisherPublications![0].id).toBe("publisher-1");
  expect(localDay(placement.scheduledAt)).toBe(localDay(Date.now() + 86_400_000));
  expect(Date.parse(placement.deleteAt!) - Date.parse(placement.scheduledAt)).toBe(86_400_000);
});

it("schedules a ready own exit and explicitly defers the partner promo", async () => {
  const user = userEvent.setup(), { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await user.click(screen.getByRole("button", { name: /Add a promo/ }));
  await user.click(screen.getByRole("button", { name: "Channel a" }));
  await user.click(screen.getByRole("button", { name: /Add later/ }));
  await next(user);
  await chooseMine(user, "a");
  await openPost(user);
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  await user.type(screen.getByPlaceholderText("Post text"), "Partner text");
  await next(user);
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSaveDraft).not.toHaveBeenCalled();
  const payload = onSubmit.mock.calls[0][0] as typeof onSubmit.mock.calls[0][0] & { pendingPlacements: Array<{ side: string; targetChannelId: string; placements: unknown[] }> };
  expect(payload.pendingPlacements).toEqual([expect.objectContaining({ side: "PARTNER", targetChannelId: "a", placements: [] })]);
  expect(payload.targets).toEqual([]);
  expect(payload.publicationPost.partnerPublications).toEqual([]);
});

it("schedules every publication with its own time, format and post, and names the one still without a post", async () => {
  const user = userEvent.setup(), { onSubmit } = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await chooseMine(user, "a");
  await waitFor(() => expect(screen.getByRole("button", { name: "1/24" })).toHaveAttribute("aria-pressed", "true"));
  await user.click(day(3));
  const inRow = (number: number) => within(screen.getByRole("region", { name: `Publication ${number}` }));
  for (const number of [1, 2]) {
    await user.click(inRow(number).getByRole("button", { name: /^Add the post for this placement/ }));
    await user.click(inRow(number).getByRole("radio", { name: /Write here/ }));
    if (number === 2) {
      await next(user);
      expect(screen.getByRole("alert")).toHaveTextContent("Publication 2. Add a text or at least one picture.");
    }
    await user.type(inRow(number).getByPlaceholderText("Post text"), `Text ${number}`);
  }
  await openRow(user, 2);
  await user.click(inRow(2).getByRole("button", { name: "1/48" }));
  fireEvent.change(screen.getByLabelText("Time: Publication 2"), { target: { value: "09:15" } });
  await next(user);
  // The review opens the very post of a publication and never makes up a forecast.
  expect(screen.queryByText("How it looks in Telegram")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Preview: Publication 2" }));
  expect(within(screen.getAllByRole("dialog").at(-1)!).getByText("Text 2")).toBeVisible();
  await user.keyboard("{Escape}");
  expect(within(screen.getByRole("region", { name: "Views forecast" })).getAllByText("no data yet")).toHaveLength(3);
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  const sent = onSubmit.mock.calls[0][0].publicationPost.publisherPublications!;
  expect(sent.map((item) => [item.post.text, item.placements[0].telegramAdProductId])).toEqual([["Text 1", "a-124"], ["Text 2", "a-148"]]);
  expect(sent[1].placements[0].scheduledAt).toBe(zonedDateTimeToUtc(localDay(Date.now() + 3 * 86_400_000), "09:15", "Europe/Warsaw").toISOString());
});

it("schedules an explicit own debt with a ready partner promo and tracking link", async () => {
  const user = userEvent.setup(), { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await chooseMine(user, "a");
  await openPost(user);
  await user.click(screen.getByRole("radio", { name: /Add later/ }));
  await next(user);
  expect(screen.getByRole("button", { name: "Schedule" })).toBeVisible();
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSaveDraft).not.toHaveBeenCalled();
  const payload = onSubmit.mock.calls[0][0] as typeof onSubmit.mock.calls[0][0] & { pendingPlacements: Array<{ side: string; placements: unknown[] }> };
  expect(payload.publicationPost.publisherPublications).toEqual([]);
  expect(payload.publicationPost.publisherPlacements).toEqual([]);
  expect(payload.publicationPost.partnerPublications).toMatchObject([{ target: { telegramChannelId: "a", inviteLinkId: "l-a" }, post: { text: "Read p-a" } }]);
  expect(payload.pendingPlacements).toMatchObject([{ side: "MINE", placements: [{ telegramChannelId: "a" }] }]);
});

it("schedules a ready post and saves an explicitly deferred exit without scheduling it", async () => {
  const takenAt = zonedDateTimeToUtc(localDay(Date.now() + 3 * 86_400_000), "09:15", "Europe/Warsaw").toISOString();
  vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([{ ...last, status: "SCHEDULED", advertiser: { id: "crm", displayName: "Partner", telegramUsername: "@new_partner" }, publicationPost: { publisherPlacements: [{ telegramChannelId: "a", scheduledAt: takenAt }] } } as unknown as CrossPromotionPlan]);
  const user = userEvent.setup(), { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await chooseMine(user, "a");
  await waitFor(() => expect(screen.getByRole("button", { name: "1/24" })).toHaveAttribute("aria-pressed", "true"));
  await user.click(day(3));
  const row = (number: number) => within(screen.getByRole("region", { name: `Publication ${number}` }));
  await user.click(row(1).getByRole("button", { name: /^Add the post for this placement/ }));
  await user.click(row(1).getByRole("radio", { name: /Write here/ }));
  await user.type(row(1).getByPlaceholderText("Post text"), "Ready post");
  await user.click(row(2).getByRole("button", { name: /^Add the post for this placement/ }));
  await user.click(row(2).getByRole("radio", { name: /Add later/ }));
  await openRow(user, 2);
  await user.click(row(2).getByRole("button", { name: "1/48" }));
  fireEvent.change(screen.getByLabelText("Time: Publication 2"), { target: { value: "09:15" } });
  await next(user);
  expect(screen.getByText(/time is not reserved/i)).toBeVisible();
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSaveDraft).not.toHaveBeenCalled();
  const payload = onSubmit.mock.calls[0][0] as typeof onSubmit.mock.calls[0][0] & { pendingPlacements: Array<{ side: string; placements: Array<{ telegramChannelId: string; scheduledAt: string; telegramAdProductId?: string | null }> }> };
  expect(payload.publicationPost.publisherPublications?.map((item) => item.post.text)).toEqual(["Ready post"]);
  expect(payload.pendingPlacements).toHaveLength(1);
  expect(payload.pendingPlacements[0]).toMatchObject({ side: "MINE", placements: [{ telegramChannelId: "a", telegramAdProductId: "a-148" }] });
  expect(payload.pendingPlacements[0].placements[0].scheduledAt).toBe(zonedDateTimeToUtc(localDay(Date.now() + 3 * 86_400_000), "09:15", "Europe/Warsaw").toISOString());
});

it("keeps the first exit as a debt when a later exit has the ready post", async () => {
  const user = userEvent.setup(), { onSubmit } = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await chooseMine(user, "a");
  await waitFor(() => expect(screen.getByRole("button", { name: "1/24" })).toHaveAttribute("aria-pressed", "true"));
  await user.click(day(3));
  const row = (number: number) => within(screen.getByRole("region", { name: `Publication ${number}` }));
  await user.click(row(1).getByRole("button", { name: /^Add the post for this placement/ }));
  await user.click(row(1).getByRole("radio", { name: /Add later/ }));
  await user.click(row(2).getByRole("button", { name: /^Add the post for this placement/ }));
  await user.click(row(2).getByRole("radio", { name: /Write here/ }));
  await user.type(row(2).getByPlaceholderText("Post text"), "Second post");
  await next(user);
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  const payload = onSubmit.mock.calls[0][0] as typeof onSubmit.mock.calls[0][0] & { pendingPlacements: Array<{ clientId: string; side: string }> };
  expect(payload.publicationPost.text).toBe("Second post");
  expect(payload.publicationPost.publisherPublications?.map((item) => item.post.text)).toEqual(["Second post"]);
  expect(payload.publicationPost.publisherPublications?.[0].id).toBe("publisher-1");
  expect(payload.pendingPlacements).toEqual([expect.objectContaining({ side: "MINE" })]);
});

it("9995: a V2 save while channel formats are loading waits for them and keeps the delete time", async () => {
  const user = userEvent.setup();
  let loaded!: (value: Record<string, unknown>) => void;
  vi.mocked(telegramAdSalesApi.listProductsByChannels).mockReturnValueOnce(new Promise((resolve) => { loaded = resolve as never; }));
  const { onSubmit } = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await chooseMine(user, "a");
  await openPost(user);
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  await user.type(screen.getByPlaceholderText("Post text"), "Partner text");
  await next(user);
  expect(screen.getByRole("alert")).toHaveTextContent("Channel formats are still loading");
  expect(screen.queryByRole("button", { name: "Schedule" })).toBeNull();
  expect(onSubmit).not.toHaveBeenCalled();
  await act(async () => loaded({ a: [{ id: "a-124", name: "1/24", deleteAfterHours: 24 }] }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  await next(user);
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(JSON.stringify(onSubmit.mock.calls[0][0])).toMatch(/"deleteAt":"\d{4}-/);
});

it("keeps a hosted V2 promotion open after partial save and retries the same entered data", async () => {
  const user = userEvent.setup();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  const { onSubmit } = open("DIRECT_MUTUAL", null, true);
  onSubmit.mockResolvedValueOnce({ saveReport: { failed: [{}], edited: [{}] } }).mockResolvedValue(undefined);
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await chooseMine(user, "a");
  await waitFor(() => expect(screen.getByRole("button", { name: "1/24" })).toHaveAttribute("aria-pressed", "true"));
  await openPost(user);
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  await user.type(screen.getByPlaceholderText("Post text"), "Partner text");
  await next(user);
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(await screen.findByText("@new_partner")).toBeVisible();
  expect(await screen.findByText(/Telegram did not confirm 1 of 2 channel changes/)).toBeVisible();
  const firstPayload = onSubmit.mock.calls[0][0];
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
  expect(onSubmit.mock.calls[1][0]).toEqual(firstPayload);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(localStorage.getItem(workspaceModalDraftStorageKey(promotionDraftNamespace("DIRECT_MUTUAL"), "workspace-a"))).toBeNull();
});

it("advertises own channels: what first, never the same channel on both sides, one post with every link", async () => {
  const user = userEvent.setup(), { onSubmit, onKind } = open("OWN_CHANNELS");
  expect(await screen.findByRole("heading", { name: "What do we advertise?" })).toBeVisible();
  expect(screen.getByRole("button", { name: "My channels" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Folder" }));
  expect(onKind).toHaveBeenCalledWith("FOLDER");
  await user.click(screen.getByRole("checkbox", { name: /Channel a/ }));
  await user.click(screen.getByRole("checkbox", { name: /Channel b/ }));
  await next(user, "Next: 2 channels");
  expect(screen.queryByRole("checkbox", { name: /Channel a/ })).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: /Channel c/ }));
  await next(user, "Next: 1 channel");
  expect(screen.queryByText("Format")).toBeNull();
  await next(user);
  expect(await screen.findByRole("radio", { name: "Promo a" })).toBeChecked();
  await waitFor(() => expect(screen.getByText("https://t.me/+b")).toBeVisible());
  await next(user);
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  const payload = onSubmit.mock.calls[0][0];
  expect(payload).toMatchObject({ kind: "OWN_CHANNELS", publisherChannelIds: ["c"], advertiserId: null, targets: [{ telegramChannelId: "a" }, { telegramChannelId: "b" }] });
  expect(payload.publicationPost.text).toContain("https://t.me/+b");
});

it("keeps the window open with the server's reason", async () => {
  const user = userEvent.setup(), spies = open("OWN_CHANNELS");
  spies.onSubmit.mockRejectedValue(new Error("The slot is gone"));
  await user.click(await screen.findByRole("checkbox", { name: /Channel a/ }));
  await next(user, "Next: 1 channel");
  await user.click(screen.getByRole("checkbox", { name: /Channel c/ }));
  await next(user, "Next: 1 channel");
  await next(user);
  await screen.findByRole("radio", { name: "Promo a" });
  await waitFor(() => expect(screen.getByText("https://t.me/+a")).toBeVisible());
  await next(user);
  await next(user, "Schedule");
  expect(await screen.findByRole("alert")).toHaveTextContent("The slot is gone");
  expect(spies.onClose).not.toHaveBeenCalled();
});

it("does not ask about a draft before anything is answered", async () => {
  const user = userEvent.setup(), { onClose } = open("DIRECT_MUTUAL", null, false, [
    { id: "n", name: "Default", isDefaultForVp: true, channels: [{ id: "a" }, { id: "b" }] },
  ]);
  await screen.findByLabelText("Partner");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
});

it("offers the client base before anything is typed, earlier partners first", async () => {
  open("DIRECT_MUTUAL");
  const known = await screen.findByRole("radio", { name: /Known Client/ });
  const rows = screen.getAllByRole("radio");
  expect(rows[0]).toHaveTextContent("Partner One");
  expect(rows[1]).toBe(known);
  expect(telegramAdSalesApi.searchAdvertisers).not.toHaveBeenCalled();
});

const adSlot = (days: number, time: string) => {
  const date = localDay(Date.now() + days * 86_400_000);
  return { slotId: date + time, scheduledAt: zonedDateTimeToUtc(date, time, "Europe/Warsaw").toISOString(), title: "", kind: "AD", time, timezone: "Europe/Warsaw", state: "AVAILABLE" };
};
const freeSlots = (byChannel: Record<string, ReturnType<typeof adSlot>[]>) =>
  vi.mocked(telegramPublicationSchedulesApi.occurrencesByChannels).mockResolvedValue(byChannel as never);
/** Own channels: advertise A in the named channels and stop at the time. */
async function toTime(user: UserEvent, publishers: string[]) {
  await user.click(await screen.findByRole("checkbox", { name: /Channel a/ }));
  await next(user, "Next: 1 channel");
  for (const id of publishers) await user.click(screen.getByRole("checkbox", { name: new RegExp(`Channel ${id}`) }));
  await next(user, /^Next: /);
}

it("starts from a free slot instead of the current minute and keeps a time chosen by hand", async () => {
  freeSlots({ c: [adSlot(1, "12:01"), adSlot(1, "18:01"), adSlot(1, "21:01"), adSlot(2, "12:01"), adSlot(2, "18:01")] });
  const user = userEvent.setup();
  open("OWN_CHANNELS");
  await toTime(user, ["c"]);
  await waitFor(() => expect(screen.getByRole("button", { name: /^21:01/ })).toHaveAttribute("aria-pressed", "true"));
  const days = () => within(screen.getByRole("button", { name: "Today" }).parentElement!).getAllByRole("button");
  await user.click(days()[2]);
  // The suggestion follows the day while nobody chose a time.
  await waitFor(() => expect(screen.getByRole("button", { name: /^18:01/ })).toHaveAttribute("aria-pressed", "true"));
  await user.click(days()[1]);
  await user.click(await screen.findByRole("button", { name: /^21:01/ }));
  await user.click(days()[2]);
  await waitFor(() => expect(screen.queryAllByRole("button", { name: /^21:01/ })).toHaveLength(1));
  expect(screen.getByRole("button", { name: /^21:01/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /^18:01/ })).toHaveAttribute("aria-pressed", "false");
});

it("offers the last free slot even when the time the form was created at is a free slot itself", async () => {
  vi.useFakeTimers({ now: new Date("2030-01-10T11:00:00Z"), toFake: ["Date"] });
  freeSlots({ c: [adSlot(1, "12:00"), adSlot(1, "21:01")] });
  const user = userEvent.setup();
  open("OWN_CHANNELS");
  await toTime(user, ["c"]);
  await waitFor(() => expect(screen.getByRole("button", { name: /^21:01/ })).toHaveAttribute("aria-pressed", "true"));
});

it("keeps the time and the per-channel times of a reopened draft", async () => {
  vi.useFakeTimers({ now: new Date("2030-01-10T11:00:00Z"), toFake: ["Date"] });
  // The common time equals the minute an empty form would start from: it was still saved on purpose.
  const user = userEvent.setup(), createdAt = new Date().toISOString(), date = "2030-01-11", time = "12:00";
  const settings = { formatIds: {}, dates: { b: date, c: date }, times: { b: time, c: "09:15" } };
  localStorage.setItem(workspaceModalDraftStorageKey(promotionDraftNamespace("OWN_CHANNELS"), selectedWorkspaceDraftScope()), JSON.stringify({ version: 3, drafts: [{
    id: "saved", createdAt, updatedAt: createdAt, schemaVersion: 1, form: {
      iconId: null, title: "Saved one", publisherMode: "channels", publisherNetworkId: "", publisherIds: ["b", "c"], partnerIds: [],
      targets: [{ telegramChannelId: "a", promoId: "", inviteLinkId: "" }], post: emptyCrossPromotionPost(), additionalPublisherPosts: [], date, partnerDate: date, time,
      publisherSettings: settings, partnerSettings: { formatIds: {}, times: {} }, outboundMode: "PROMO", outboundPost: emptyCrossPromotionPost(), importedChannels: [],
    },
  }] }));
  freeSlots({ b: [adSlot(1, "23:58")], c: [adSlot(1, "23:58")] });
  open("OWN_CHANNELS");
  await user.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await next(user, "Next: 1 channel");
  await next(user, "Next: 2 channels");
  expect(await screen.findByRole("button", { name: /^23:58/ })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: new RegExp(`^${time}`) })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByText("Different per channel"));
  expect(screen.getByLabelText("Time: Channel b")).toHaveValue(time);
  expect(screen.getByLabelText("Time: Channel c")).toHaveValue("09:15");
});

it("previews for every channel exactly the post that is sent to it", async () => {
  const user = userEvent.setup(), createdAt = new Date().toISOString(), date = localDay(Date.now() + 2 * 86_400_000);
  const own = (id: string) => ({ id: `own-${id}`, url: `https://t.me/+own-${id}` });
  localStorage.setItem(workspaceModalDraftStorageKey(promotionDraftNamespace("OWN_CHANNELS"), selectedWorkspaceDraftScope()), JSON.stringify({ version: 3, drafts: [{
    id: "saved", createdAt, updatedAt: createdAt, schemaVersion: 1, form: {
      iconId: null, title: "Saved one", publisherMode: "channels", publisherNetworkId: "", publisherIds: ["b", "c"], partnerIds: [],
      targets: [{ telegramChannelId: "a", promoId: "p-a", inviteLinkId: "l-a", publisherInviteLinks: { b: own("b"), c: own("c") } }],
      post: emptyCrossPromotionPost(), additionalPublisherPosts: [], date, partnerDate: date, time: "12:00",
      publisherSettings: { formatIds: {}, times: {} }, partnerSettings: { formatIds: {}, times: {} }, outboundMode: "PROMO", outboundPost: emptyCrossPromotionPost(), importedChannels: [],
    },
  }] }));
  const { onSubmit } = open("OWN_CHANNELS");
  await user.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await next(user, "Next: 1 channel");
  await next(user, "Next: 2 channels");
  await next(user);
  await waitFor(() => expect(screen.getByRole("radio", { name: "Promo a" })).toBeChecked());
  await next(user);
  const seen: Record<string, string> = {};
  for (const id of ["b", "c"]) {
    await user.click(await screen.findByRole("button", { name: `Preview: Channel ${id}` }));
    const shown = screen.getByRole("dialog", { name: "How it looks in Telegram" });
    expect(within(shown).getByText(`Channel ${id}`)).toBeVisible();
    seen[id] = shown.textContent ?? "";
    await user.click(within(shown).getAllByRole("button", { name: "Back" })[0]);
  }
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  const sent = onSubmit.mock.calls[0][0].publicationPost.publisherPublications!;
  expect(sent.map(({ placements }) => placements[0].telegramChannelId)).toEqual(["b", "c"]);
  for (const { post, placements: [{ telegramChannelId }] } of sent) {
    expect(post.text).toContain(own(telegramChannelId).url);
    expect(seen[telegramChannelId]).toContain(own(telegramChannelId).url);
    expect(seen[telegramChannelId]).not.toContain("https://t.me/+a");
  }
});

it("stops suggesting once one channel got a time of its own", async () => {
  const free = [adSlot(1, "12:01"), adSlot(1, "21:01"), adSlot(2, "18:01")];
  freeSlots({ b: free, c: free });
  const user = userEvent.setup();
  open("OWN_CHANNELS");
  await toTime(user, ["b", "c"]);
  await waitFor(() => expect(screen.getByRole("button", { name: /^21:01/ })).toHaveAttribute("aria-pressed", "true"));
  await user.click(screen.getByText("Different per channel"));
  fireEvent.change(screen.getByLabelText("Time: Channel c"), { target: { value: "09:15" } });
  await user.click(within(screen.getByRole("button", { name: "Today" }).parentElement!).getAllByRole("button")[2]);
  expect(await screen.findByRole("button", { name: /^18:01/ })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByLabelText("Time: Channel c")).toHaveValue("09:15");
});

/** A mutual promotion in channel C with a repeat on the third day, its time typed as 18:01 next to the post. */
async function withRepeatByHand(user: UserEvent) {
  freeSlots({ c: [adSlot(1, "12:01"), adSlot(1, "18:01"), adSlot(1, "21:01"), adSlot(2, "12:01"), adSlot(2, "18:01"), adSlot(2, "21:01"), adSlot(3, "12:01"), adSlot(3, "18:01"), adSlot(4, "12:01")] });
  open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  await chooseMine(user, "c");
  await suggests("21:01");
  await user.click(day(2));
  await suggests("21:01");
  await waitFor(() => expect(screen.getByRole("button", { name: "1/24" })).toHaveAttribute("aria-pressed", "true"));
  await openRow(user, 2);
  fireEvent.change(screen.getByLabelText("Time: Publication 2"), { target: { value: "18:01" } });
  await suggests("21:01");
}
const row = (number: number) => screen.getByRole("button", { name: new RegExp(`^Publication ${number}`) });
const openRow = (user: UserEvent, number: number) => user.click(row(number));
const day = (index: number) => within(screen.getByRole("button", { name: "Today" }).parentElement!).getAllByRole("button")[index];
/** The common time: an opened row lists the slots of its own day below. */
const main = () => within(screen.getByRole("group", { name: "Time" }));
const suggests = (time: string) => waitFor(() => expect(main().getByRole("button", { name: new RegExp(`^${time}`) })).toHaveAttribute("aria-pressed", "true"));

it("saves the suggested time for a channel whose slots and formats are both known already", async () => {
  freeSlots({ b: [adSlot(1, "18:01")], c: [adSlot(1, "21:01")] });
  const user = userEvent.setup();
  open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@new_partner");
  await next(user);
  await addPromo(user, "a");
  await next(user);
  const swap = async (...ids: string[]) => {
    await user.click(screen.getByRole("button", { name: /my channels/i }));
    for (const id of ids) await user.click(screen.getByRole("checkbox", { name: new RegExp(`Channel ${id}`) }));
    await user.click(screen.getByRole("button", { name: "Done" }));
  };
  await swap("c");
  await suggests("21:01");
  await swap("c", "b");
  await suggests("18:01");
  // Back to the first channel: both answers are in the cache, so the format and the time are filled in together.
  await swap("b", "c");
  await suggests("21:01");
  await waitFor(() => expect(screen.getByRole("button", { name: "1/24" })).toHaveAttribute("aria-pressed", "true"));
  // What is saved for the channel, not only the time on the button.
  const key = workspaceModalDraftStorageKey(promotionDraftNamespace("DIRECT_MUTUAL"), selectedWorkspaceDraftScope());
  await waitFor(() => expect(JSON.parse(localStorage.getItem(key)!).drafts[0].form.publisherSettings.times).toEqual({ c: "21:01" }));
});

it("never moves the time of a repeat set by hand, even after the suggestion was the same", async () => {
  const user = userEvent.setup();
  await withRepeatByHand(user);
  await user.click(day(3));
  await suggests("18:01");
  await user.click(day(4));
  await suggests("12:01");
  expect([1, 2, 3, 4].map((number) => row(number).textContent!.match(/\d\d:\d\d/)![0])).toEqual(["12:01", "18:01", "12:01", "12:01"]);
});

it("keeps the time set by hand when the repeat takes the place of the first day", async () => {
  const user = userEvent.setup();
  await withRepeatByHand(user);
  await user.click(day(3));
  await suggests("18:01");
  // The repeat becomes the main publication with the very time the suggestion stands on.
  await user.click(day(1));
  await user.click(day(4));
  await waitFor(() => expect(screen.getByText("Goes out on these days: 3")).toBeVisible());
  // The common time goes on without it.
  await suggests("12:01");
  expect([1, 2, 3].map((number) => row(number).textContent!.match(/\d\d:\d\d/)![0])).toEqual(["18:01", "12:01", "12:01"]);
});

it("keeps the time copied from the last promotion although another slot is free", async () => {
  freeSlots({ a: [adSlot(1, "23:58")] });
  const user = userEvent.setup();
  open("DIRECT_MUTUAL");
  await user.click(await screen.findByRole("button", { name: /Repeat the last promotion/ }));
  expect(await screen.findByRole("button", { name: /^23:58/ })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: /^12:00/ })).toHaveAttribute("aria-pressed", "true");
});

const ready = () => ({ title: "", text: "Partner text", imageUrls: [], buttonRows: [] });
const later = (over: object = {}) => ({ telegramChannelId: "b", promoId: null, inviteLinkId: "l-b", partnerPostLater: true, ...over });
const savedDraft = (targets: object[]) => ({ ...last, status: "DRAFT", placementPostIds: [], targets, publisherResults: [], targetResults: [], partnerResults: [],
  publicationPost: { ...ready(), formDraft: { title: "", publisherIds: ["a"], partnerIds: [], partnerContact: "@saved_partner", partnerTelegram: "@saved_partner", date: "2030-01-11", time: "12:00",
    post: ready(), targets, publisherSettings: { formatIds: { a: "a-124" }, times: {} } } } }) as unknown as CrossPromotionPlan;
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); };

it("saves two promos for the same channel and opens both for editing", async () => {
  vi.mocked(promosApi.listPage).mockImplementation(async ({ telegramChannelId: id, archived } = {}) => ({
    items: archived ? [] : [{ id: `p-${id}`, title: `Promo ${id}`, status: "active" }, { id: `q-${id}`, title: `Second ${id}`, status: "active" }],
    pagination: { hasNextPage: false, totalPages: 1 },
  }) as never);
  const user = userEvent.setup(), first = open("DIRECT_MUTUAL");
  await user.type(await screen.findByLabelText("Partner"), "@partner_two");
  await next(user);
  await addPromo(user, "a");
  await user.click(screen.getByRole("button", { name: /Add a promo/ }));
  await user.click(within(screen.getByRole("dialog", { name: "Which channel does the partner advertise?" })).getByRole("button", { name: "Channel a" }));
  await user.click(await screen.findByRole("radio", { name: "Second a" }));
  await user.click(await screen.findByRole("button", { name: /Choose a link/ }));
  await user.click(await screen.findByRole("radio", { name: /Other a/ }));
  await next(user);
  await chooseMine(user, "a");
  await openPost(user);
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  await user.type(screen.getByPlaceholderText("Post text"), "Partner post");
  await next(user);
  await next(user, "Schedule");
  await waitFor(() => expect(first.onSubmit).toHaveBeenCalledOnce());
  const saved = first.onSubmit.mock.calls[0][0];
  expect(saved.targets).toEqual([
    expect.objectContaining({ telegramChannelId: "a", promoId: "p-a", inviteLinkId: "l-a" }),
    expect.objectContaining({ telegramChannelId: "a", promoId: "q-a", inviteLinkId: "other-a" }),
  ]);
  expect(saved.targets[0].clientId).not.toBe(saved.targets[1].clientId);
  first.unmount();
  const plan = { ...savedDraft(saved.targets), ...saved, status: "SCHEDULED", id: "saved", targetResults: [], publisherResults: [], partnerResults: [], placementPostIds: [] } as CrossPromotionPlan;
  open("DIRECT_MUTUAL", plan);
  await screen.findByRole("heading", { name: "Review" });
  await user.click(screen.getByRole("button", { name: "Step 2" }));
  expect(await screen.findByRole("button", { name: /Promo a.*Change/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Second a.*Change/ })).toBeVisible();
});

it("keeps independent choices when editing a legacy shared custom post", async () => {
  const user = userEvent.setup();
  const targets = ["a", "b"].map((id) => ({ telegramChannelId: id, promoId: null, inviteLinkId: `l-${id}` }));
  const original = { ...savedDraft(targets), status: "SCHEDULED", publicationPost: {
    ...ready(), partnerPostSource: "CUSTOM", partnerPublicationPost: { ...ready(), text: "Legacy custom" },
  } } as CrossPromotionPlan;
  const first = open("DIRECT_MUTUAL", original);
  await screen.findByRole("heading", { name: "Review" });
  await user.click(screen.getByRole("button", { name: "Step 2" }));
  await user.click(screen.getAllByRole("button", { name: /Own post.*Change/ })[0]);
  await user.click(await screen.findByRole("radio", { name: "Promo a" }));
  await user.click(screen.getByRole("button", { name: "Step 4" }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(first.onUpdateDetails).toHaveBeenCalledOnce());
  const updated = first.onUpdateDetails.mock.calls[0][0];
  expect(updated).toMatchObject({ partnerPostSource: "PROMO", targets: [
    { telegramChannelId: "a", promoId: "p-a" },
    { telegramChannelId: "b", customPost: { text: "Legacy custom" } },
  ] });
  first.unmount();
  open("DIRECT_MUTUAL", { ...original, targets: updated.targets, publicationPost: { ...original.publicationPost, partnerPostSource: updated.partnerPostSource } });
  await screen.findByRole("heading", { name: "Review" });
  await user.click(screen.getByRole("button", { name: "Step 2" }));
  expect(await screen.findByRole("button", { name: /Promo a.*Change/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Own post.*Change/ })).toBeVisible();
});

it("saves an unchanged old plan even when duplicate channel rows need temporary ids", async () => {
  links.initial.mockResolvedValue([]);
  const targets = [
    { telegramChannelId: "a", promoId: "p-a", inviteLinkId: "old-one" },
    { telegramChannelId: "a", promoId: "q-a", inviteLinkId: "old-two" },
  ];
  const plan = { ...savedDraft(targets), status: "SCHEDULED", publicationPost: ready() } as CrossPromotionPlan;
  const { onUpdateDetails } = open("DIRECT_MUTUAL", plan);
  await screen.findByRole("heading", { name: "Review" });
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onUpdateDetails).toHaveBeenCalledOnce());
  expect(onUpdateDetails.mock.calls[0][0]).not.toHaveProperty("targets");
});

it("schedules a restored draft with an explicit partner debt", async () => {
  const { onSubmit } = open("DIRECT_MUTUAL", savedDraft([later()]));
  await screen.findByRole("heading", { name: "Review" }); await settle();
  await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect((onSubmit.mock.calls[0][0] as never as { pendingPlacements: unknown }).pendingPlacements).toEqual([expect.objectContaining({ side: "PARTNER", targetChannelId: "b" })]);
});

it("schedules a restored draft whose only own exit is deferred", async () => {
  const user = userEvent.setup();
  const { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL", savedDraft([{ telegramChannelId: "b", promoId: "p-b", inviteLinkId: "l-b" }]));
  await screen.findByRole("heading", { name: "Review" });
  await user.click(screen.getByRole("button", { name: "Step 3" }));
  await user.click(screen.getByRole("button", { name: /The partner post Partner text/ }));
  await user.click(screen.getByRole("radio", { name: /Add later/ }));
  await user.click(screen.getByRole("button", { name: "Step 4" }));
  await settle();
  await next(user, "Schedule");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSaveDraft).not.toHaveBeenCalled();
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    publicationPost: { publisherPublications: [] }, pendingPlacements: [{ clientId: "main", side: "MINE" }], replacedPendingIds: ["main"],
  });
});

it("keeps an old undecided partner post as a draft", async () => {
  const { onSubmit, onSaveDraft } = open("DIRECT_MUTUAL", savedDraft([later({ partnerPostLater: undefined })]));
  await screen.findByRole("heading", { name: "Review" }); await settle();
  await userEvent.click(screen.getByRole("button", { name: "Save as a draft" }));
  await waitFor(() => expect(onSaveDraft).toHaveBeenCalledOnce());
  expect(onSubmit).not.toHaveBeenCalled();
});

it("schedules a partner debt even if its remembered link is gone", async () => {
  links.initial.mockImplementation(async (id: string) => id === "b" ? [] : [{ id: `l-${id}`, name: "x", url: "https://t.me/+x", telegramChannelId: id, isDefaultForChannel: true }]);
  const { onSubmit } = open("DIRECT_MUTUAL", savedDraft([later()]));
  await screen.findByRole("heading", { name: "Review" }); await settle();
  await userEvent.click(screen.getByRole("button", { name: "Schedule" })); await settle();
  expect(onSubmit).toHaveBeenCalledOnce();
});

it("shows and sends a promo chosen in the classic editor despite a stale deferral flag", async () => {
  const { onSubmit } = open("DIRECT_MUTUAL", savedDraft([later({ promoId: "p-b" })]));
  await screen.findByRole("heading", { name: "Review" }); await settle();
  const deferredText = screen.queryAllByText(/chosen later|time is not reserved/i).map((x) => x.textContent);
  await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(deferredText).toEqual([]);
  expect(onSubmit.mock.calls[0][0].targets).toEqual([expect.objectContaining({ promoId: "p-b", inviteLinkId: "l-b" })]);
});

it("does not submit a chosen promo without its link despite a stale deferral flag", async () => {
  links.initial.mockResolvedValue([]);
  const { onSubmit } = open("DIRECT_MUTUAL", savedDraft([later({ promoId: "p-b", inviteLinkId: "" })]));
  await screen.findByRole("heading", { name: "Review" }); await settle();
  const schedule = screen.queryByRole("button", { name: "Schedule" });
  if (schedule) await userEvent.click(schedule);
  await settle();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("excludes a deferred channel from creating new links", async () => {
  open("DIRECT_MUTUAL", savedDraft([later(), { telegramChannelId: "c", promoId: "p-c", inviteLinkId: "l-c" }]));
  await screen.findByRole("heading", { name: "Review" }); await settle();
  await userEvent.click(screen.getAllByRole("button", { name: /^Edit / })[1]); await settle();
  const all = screen.queryByRole("button", { name: /A new link for every channel/ });
  expect(all?.textContent ?? "").not.toMatch(/: 2/);
});

