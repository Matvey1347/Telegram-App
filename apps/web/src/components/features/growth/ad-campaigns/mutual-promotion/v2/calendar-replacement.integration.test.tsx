import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { CrossPromotionPlan, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { authApi, promosApi, telegramAdSalesApi, telegramPublicationSchedulesApi, telegramSystemBotApi, type TelegramChannel } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PublicationCalendarEventEditor } from "@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor";
import { telegramChannelsApi, telegramChannelNetworksApi } from "@/lib/api";
import { CrossPromotionPlanModal } from "../../cross-promotion-plan-modal";

vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({workspace:{id:"w",timezone:"Europe/Warsaw",access:{isOwner:true,permissionKeys:[]}}})}));
const publishNow = vi.hoisted(() => vi.fn());
vi.mock("@/components/features/growth/ad-campaigns/use-cross-promotion-schedule-job", () => ({
  useCrossPromotionRescheduleJob: () => vi.fn(), useCrossPromotionPublishNowJob: () => vi.fn(), useCrossPromotionPublishPublicationNowJob: () => publishNow, useCrossPromotionUpdatePublicationsJob: () => vi.fn(),
}));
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

it.each(["details","job",null])("saves the details, then starts the replacement; refused: %s", async (refusal) => {
  const at = "2030-01-11T11:00:00.000Z", post = written("Old post");
  const placement = {telegramChannelId:"a",scheduledAt:at,telegramAdProductId:null};
  const plan = {...last,id:"vp-1",status:"ACTIVE",scheduledAt:at,advertiserId:"crm",partnerTelegramUsername:"@partner_one",partnerChannelIds:[],targets:[],
    placementPostIds:[{telegramChannelId:"a",managedPostId:"m",publicationId:"pub-1",isPublishedInTelegram:true}],
    baselineTargetCounters:[],baselinePublisherSubscribers:[],targetResults:[],publisherResults:[],partnerResults:[],
    publicationPost:{...post,publisherPlacements:[placement],publisherPublications:[{id:"pub-1",post,placements:[placement]}]}} as unknown as CrossPromotionPlan;
  vi.spyOn(crossPromotionPlansApi,"get").mockResolvedValue(plan);
  const details = vi.spyOn(crossPromotionPlansApi,"updateDetails");
  publishNow.mockReset().mockResolvedValue({id:"job-1"});
  if (refusal === "details") details.mockRejectedValue(new Error("Refused")); else details.mockResolvedValue(plan);
  if (refusal === "job") publishNow.mockRejectedValue(new Error("Refused"));
  vi.spyOn(telegramChannelsApi,"select").mockResolvedValue(channels as never);
  vi.spyOn(telegramChannelNetworksApi,"listOptions").mockResolvedValue([]);
  const close=vi.fn();
  const event={id:"pub-1",kind:"VP",channelId:"a",scheduledAt:at,title:"VP",crossPromotionPlanId:"vp-1"} as never;
  renderWithI18n(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <PublicationCalendarEventEditor event={event} onClose={close}/>
  </QueryClientProvider>);
  const user=userEvent.setup();
  await user.click(await screen.findByRole("button",{name:"Edit Publication 1"}));
  await openPost(user,1);
  act(()=>editor.changes.at(-1)!({...post,buttonRows:[[{text:"Link",url:"https://example.com"}]]} as TelegramSystemBotPostDraft));
  await user.click(screen.getByRole("button",{name:"Done"}));
  await user.click(screen.getByRole("button",{name:"Save changes"}));
  await user.click(await screen.findByRole("button",{name:"Delete and publish now"}));
  if (refusal) {
    expect(await screen.findByText("Refused")).toBeVisible();
    expect(close).not.toHaveBeenCalled();
  } else await vi.waitFor(()=>expect(close).toHaveBeenCalled());
  // The plan refuses other changes while the job runs.
  expect(details).toHaveBeenCalledOnce();
  expect(publishNow).toHaveBeenCalledTimes(refusal === "details" ? 0 : 1);
});

it("opens an own-channels calendar event on its own review", async () => {
  const at="2030-01-11T11:00:00.000Z", post=written("Own channel post");
  const placement={telegramChannelId:"a",scheduledAt:at,telegramAdProductId:null};
  const plan={...last,id:"vp-1",kind:"OWN_CHANNELS",status:"SCHEDULED",scheduledAt:at,partnerChannelIds:[],targets:[],
    baselineTargetCounters:[],baselinePublisherSubscribers:[],targetResults:[],publisherResults:[],partnerResults:[],placementPostIds:[],
    publicationPost:{...post,partnerPostSource:"CUSTOM",publisherPlacements:[placement],publisherPublications:[{id:"pub-1",post,placements:[placement]}]}} as unknown as CrossPromotionPlan;
  vi.spyOn(crossPromotionPlansApi,"get").mockResolvedValue(plan);
  vi.spyOn(telegramChannelsApi,"select").mockResolvedValue(channels as never);
  vi.spyOn(telegramChannelNetworksApi,"listOptions").mockResolvedValue([]);
  const event={id:"pub-1",kind:"VP",channelId:"a",scheduledAt:at,title:"Own",crossPromotionPlanId:"vp-1"} as never;
  renderWithI18n(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <PublicationCalendarEventEditor event={event} onClose={vi.fn()}/>
  </QueryClientProvider>);
  expect(await screen.findByRole("heading",{name:"Review"})).toBeVisible();
  expect(screen.getAllByText("My channels").length).toBeGreaterThan(0);
  expect(screen.queryByText("Could not load the promotion. Try again.")).toBeNull();
});
