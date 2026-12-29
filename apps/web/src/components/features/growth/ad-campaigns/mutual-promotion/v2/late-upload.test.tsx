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

it.each([true,false])("handles replacement confirmation when it fails: %s", async (fails) => {
  const at = "2030-01-11T11:00:00.000Z", post = written("Old post");
  const placement = {telegramChannelId:"a",scheduledAt:at,telegramAdProductId:null};
  const plan = {...last,status:"ACTIVE",scheduledAt:at,advertiserId:"crm",partnerTelegramUsername:"@partner_one",partnerChannelIds:[],targets:[],
    placementPostIds:[{telegramChannelId:"a",managedPostId:"m",publicationId:"pub-1",isPublishedInTelegram:true}],
    baselineTargetCounters:[],baselinePublisherSubscribers:[],targetResults:[],publisherResults:[],partnerResults:[],
    publicationPost:{...post,publisherPlacements:[placement],publisherPublications:[{id:"pub-1",post,placements:[placement]}]}} as unknown as CrossPromotionPlan;
  const replace = vi.fn(), close = vi.fn();
  if (fails) replace.mockRejectedValue(new Error("Telegram refused replacement")); else replace.mockResolvedValue({});
  renderWithI18n(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={plan} mode="edit" channels={channels} networks={[]} loading={false} saving={false}
      onSubmit={vi.fn()} onSaveDraft={vi.fn()} onClose={close} onUpdateDetails={vi.fn()} onReplacePublicationAndPublishNow={replace}/>
  </QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button",{name:"Edit Publication 1"}));
  await openPost(user,1);
  act(()=>editor.changes.at(-1)!({...post,buttonRows:[[{text:"Link",url:"https://example.com"}]]} as TelegramSystemBotPostDraft));
  await user.click(screen.getByRole("button",{name:"Done"}));
  await user.click(screen.getByRole("button",{name:"Save changes"}));
  await user.click(await screen.findByRole("button",{name:"Delete and publish now"}));
  if (fails) {
    expect(await screen.findByText("Telegram refused replacement")).toBeVisible();
    expect(screen.getByRole("button",{name:"Save changes"})).toBeDisabled();
    expect(close).not.toHaveBeenCalled();
  } else await vi.waitFor(()=>expect(close).toHaveBeenCalledOnce());
});

it("keeps the days chosen while a picture was still uploading", async () => {
  const user = userEvent.setup();
  await writeHere(user);
  // The editor keeps the callback it had when the upload began.
  const uploaded = editor.changes.at(-1)!;
  await user.click(days()[2]);
  expect(screen.getByText("Goes out on these days: 2")).toBeVisible();
  act(() => uploaded(written("Uploaded")));
  expect(screen.getByText("Goes out on these days: 2")).toBeVisible();
});

it("drops an upload whose publication was removed instead of writing it over the next one", async () => {
  const user = userEvent.setup();
  await writeHere(user);
  const first = days().find((day) => day.getAttribute("aria-pressed") === "true")!.textContent!;
  const uploaded = editor.changes.at(-1)!;
  await user.click(days()[2]);
  await openPost(user, 2);
  act(() => editor.changes.at(-1)!(written("Second")));
  await user.click(days().find((day) => day.textContent === first)!);
  expect(editor.drafts.at(-1)!.text).toBe("Second");
  act(() => uploaded(written("First picture")));
  expect(editor.drafts.at(-1)!.text).toBe("Second");
});

it("does not give a removed publication's picture to a repeat moved onto the same day", async () => {
  const user = userEvent.setup();
  await writeHere(user);
  const first = days().find((day) => day.getAttribute("aria-pressed") === "true")!.textContent!;
  const uploaded = editor.changes.at(-1)!;
  await user.click(days()[2]);
  await openPost(user, 2);
  act(() => editor.changes.at(-1)!(written("Second")));
  // The repeat moves onto the day of the main publication, picked in the calendar as a person would.
  const day = first.match(/\d+/)![0];
  await user.click(within(screen.getByRole("region", { name: "Publication 2" })).getByRole("button", { name: /^Publication 2/ }));
  await user.click(screen.getByRole("button", { name: "Select Date: Publication 2" }));
  await user.click(screen.getByRole("button", { name: day }));
  expect((screen.getAllByLabelText(/^Date: Publication/)[0] as HTMLInputElement).value).toMatch(new RegExp(`-${day.padStart(2, "0")}$`));
  await user.click(within(screen.getByRole("region", { name: "Publication 1" })).getByRole("button", { name: /^Publication 1/ }));
  await user.click(screen.getByRole("button", { name: "Remove: Publication 1" }));
  await openPost(user, 1);
  expect(editor.drafts.at(-1)!.text).toBe("Second");
  act(() => uploaded(written("First picture")));
  expect(editor.drafts.at(-1)!.text).toBe("Second");
});

it("keeps an upload when the only publication moves to another day", async () => {
  const user = userEvent.setup();
  await writeHere(user);
  const first = days().find((day) => day.getAttribute("aria-pressed") === "true")!.textContent!;
  const uploaded = editor.changes.at(-1)!;
  await user.click(days().find((day) => day.textContent === first)!);
  await user.click(days()[2]);
  act(() => uploaded(written("Picture")));
  expect(editor.drafts.at(-1)!.text).toBe("Picture");
});

