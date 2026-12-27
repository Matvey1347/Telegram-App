import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { CrossPromotionPlan, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { authApi, promosApi, telegramAdSalesApi, telegramPublicationSchedulesApi, telegramSystemBotApi, type TelegramChannel } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrossPromotionPlanModal } from "../../cross-promotion-plan-modal";

const editor = vi.hoisted(() => ({ changes: [] as ((post: TelegramSystemBotPostDraft) => void)[], drafts: [] as TelegramSystemBotPostDraft[] }));
vi.mock("@/components/features/telegram/telegram/telegram-post-draft-editor", () => ({
  TelegramPostDraftEditor: ({ draft, onChange }: { draft: TelegramSystemBotPostDraft; onChange: (post: TelegramSystemBotPostDraft) => void }) => {
    editor.drafts.push(draft); editor.changes.push(onChange); return null;
  },
}));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({ ...await original<object>(), getTelegramChannelInitialInviteLink: vi.fn().mockResolvedValue([]) }));

const channels = ["a", "b"].map((id) => ({ id, title: `Channel ${id}`, adminLinks: [{}] }) as unknown as TelegramChannel);
const last = {
  id: "last", kind: "DIRECT_MUTUAL", status: "COMPLETED", title: "Partner One", scheduledAt: "2026-12-01T11:00:00.000Z", publisherChannelIds: ["a"],
  advertiser: { id: "crm", displayName: "Partner One", telegramUsername: "@partner_one", photoUrl: null }, targets: [{ telegramChannelId: "b", promoId: null }],
  publicationPost: {},
} as unknown as CrossPromotionPlan;
let clock = 0;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: new Date("2030-01-10T08:00:00Z"), toFake: ["Date"] });
  editor.changes = [];
  editor.drafts = [];
  vi.spyOn(performance, "now").mockImplementation(() => clock += 1000);
  vi.spyOn(authApi, "me").mockResolvedValue({ workspace: { timezone: "Europe/Warsaw" }, user: {} } as Awaited<ReturnType<typeof authApi.me>>);
  vi.spyOn(telegramSystemBotApi, "connection").mockResolvedValue({ connected: false } as Awaited<ReturnType<typeof telegramSystemBotApi.connection>>);
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [] } as never);
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue({});
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({});
  vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([last]);
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [], pagination: { hasNextPage: false, totalPages: 1 } } as never);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

async function writeHere(user: UserEvent) {
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={null} mode="create" channels={channels} networks={[]} loading={false} saving={false}
      onSubmit={vi.fn()} onSaveDraft={vi.fn()} onClose={vi.fn()} onKind={vi.fn()} />
  </QueryClientProvider>);
  await user.click(await screen.findByRole("button", { name: /Repeat the last promotion/ }));
  await openPost(user, 1);
}
/** Opens the post of the numbered row: its editor is the last one shown. */
async function openPost(user: UserEvent, row: number) {
  await user.click(within(screen.getByRole("region", { name: `Publication ${row}` })).getByRole("button", { name: /^(Add the post|The partner post)/ }));
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
}
const days = () => within(screen.getByRole("button", { name: "Today" }).parentElement!).getAllByRole("button");
const written = (text: string) => ({ title: "", text, imageUrls: [], buttonRows: [] }) as unknown as TelegramSystemBotPostDraft;

it("does not reschedule an existing promotion while its selected promo is still loading", async () => {
  const at="2030-01-11T11:00:00.000Z", post=written("Old post");
  const placement={telegramChannelId:"a",scheduledAt:at,telegramAdProductId:null};
  const plan={...last,status:"SCHEDULED",scheduledAt:at,advertiserId:"crm",partnerTelegramUsername:"@partner_one",partnerChannelIds:[],
    targets:[{telegramChannelId:"b",promoId:"promo-1",inviteLinkId:"link-1"}],
    baselineTargetCounters:[],baselinePublisherSubscribers:[],targetResults:[],publisherResults:[],partnerResults:[],
    publicationPost:{...post,partnerPostSource:"PROMO",publisherPlacements:[placement],publisherPublications:[{id:"pub-1",post,placements:[placement]}]}} as unknown as CrossPromotionPlan;
  vi.spyOn(promosApi,"get").mockImplementation(()=>new Promise(()=>{}));
  const save=vi.fn().mockResolvedValue({});
  renderWithI18n(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={plan} mode="edit" channels={channels} networks={[]} loading={false} saving={false}
      onSubmit={save} onSaveDraft={vi.fn()} onClose={vi.fn()} onUpdateDetails={vi.fn()}/>
  </QueryClientProvider>);
  const user=userEvent.setup();
  await user.click(await screen.findByRole("button",{name:"Edit Publication 1"}));
  await user.click(within(screen.getByRole("region",{name:"Publication 1"})).getByRole("button",{name:/^Publication 1/}));
  await user.click(screen.getByRole("button",{name:"Select Date: Publication 1"}));
  await user.click(screen.getByRole("button",{name:"12"}));
  await user.click(screen.getByRole("button",{name:"Done"}));
  await user.click(screen.getByRole("button",{name:"Save changes"}));
  expect(await screen.findByText(/Posts and links are still loading/)).toBeVisible();
  expect(save).not.toHaveBeenCalled();
});

it("saves details without waiting for unchanged promo content", async () => {
  const at="2030-01-11T11:00:00.000Z", post=written("Old post");
  const placement={telegramChannelId:"a",scheduledAt:at,telegramAdProductId:null};
  const plan={...last,status:"SCHEDULED",scheduledAt:at,advertiserId:"crm",partnerTelegramUsername:"@partner_one",partnerChannelIds:[],
    targets:[{telegramChannelId:"b",promoId:"promo-1",inviteLinkId:"link-1"}],
    baselineTargetCounters:[],baselinePublisherSubscribers:[],targetResults:[],publisherResults:[],partnerResults:[],
    publicationPost:{...post,partnerPostSource:"PROMO",publisherPlacements:[placement],publisherPublications:[{id:"pub-1",post,placements:[placement]}]}} as unknown as CrossPromotionPlan;
  vi.spyOn(promosApi,"get").mockImplementation(()=>new Promise(()=>{}));
  const details=vi.fn().mockResolvedValue({}), save=vi.fn();
  renderWithI18n(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={plan} mode="edit" channels={channels} networks={[]} loading={false} saving={false}
      onSubmit={save} onSaveDraft={vi.fn()} onClose={vi.fn()} onUpdateDetails={details}/>
  </QueryClientProvider>);
  await userEvent.click(await screen.findByRole("button",{name:"Save changes"}));
  await vi.waitFor(()=>expect(details).toHaveBeenCalledOnce());
  expect(save).not.toHaveBeenCalled();
});
