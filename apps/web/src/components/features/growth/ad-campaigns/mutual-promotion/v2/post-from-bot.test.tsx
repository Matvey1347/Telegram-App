import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { authApi, promosApi, telegramAdSalesApi, telegramPublicationSchedulesApi, telegramSystemBotApi, type TelegramChannel } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrossPromotionPlanModal } from "../../cross-promotion-plan-modal";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/providers/telegram-system-bot-import-conflict-provider", () => ({ useTelegramSystemBotImportConflict: () => vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...await original<object>(), getTelegramChannelInitialInviteLink: vi.fn().mockResolvedValue([]) }));

const channels = ["a", "b"].map((id) => ({ id, title: `Channel ${id}`, adminLinks: [{}] }) as unknown as TelegramChannel);
const last = {
  id: "last", kind: "DIRECT_MUTUAL", status: "COMPLETED", title: "Partner One", scheduledAt: "2026-12-01T11:00:00.000Z", publisherChannelIds: ["a"],
  advertiser: { id: "crm", displayName: "Partner One", telegramUsername: "@partner_one", photoUrl: null }, targets: [{ telegramChannelId: "b", promoId: null }],
  publicationPost: {},
} as unknown as CrossPromotionPlan;
let clock = 0, arrived = false;
const cancelled = vi.fn();

beforeEach(() => {
  localStorage.clear();
  arrived = false;
  cancelled.mockReset().mockResolvedValue({});
  vi.useFakeTimers({ now: new Date("2030-01-10T08:00:00Z"), shouldAdvanceTime: true });
  vi.spyOn(performance, "now").mockImplementation(() => clock += 1000);
  vi.spyOn(authApi, "me").mockResolvedValue({ workspace: { timezone: "Europe/Warsaw" }, user: {} } as Awaited<ReturnType<typeof authApi.me>>);
  vi.spyOn(telegramSystemBotApi, "connection").mockResolvedValue({ connected: true, currentWorkspaceId: "w", botUsername: "sys_bot" } as Awaited<ReturnType<typeof telegramSystemBotApi.connection>>);
  vi.spyOn(telegramSystemBotApi, "startPostImport").mockResolvedValue({ workflowId: "wf" } as never);
  vi.spyOn(telegramSystemBotApi, "readPostImport").mockImplementation(async () => (arrived
    ? { status: "COMPLETED", ready: true, drafts: [{ title: "", text: "From the bot chat", imageUrls: [], buttonRows: [] }] } : { status: "ACTIVE", ready: false, drafts: [] }) as never);
  vi.spyOn(telegramSystemBotApi, "cancelPostImport").mockImplementation(cancelled);
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [] } as never);
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue({});
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({});
  vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([last]);
  vi.spyOn(promosApi, "listPage").mockImplementation(async ({ telegramChannelId: id, archived } = {}) => (
    { items: archived ? [] : [{ id: `p-${id}`, title: `Promo ${id}`, text: `Read ${id}`, status: "active" }], pagination: { hasNextPage: false, totalPages: 1 } }) as never);
  vi.spyOn(promosApi, "get").mockImplementation(async (id) => ({ id, title: id, text: `Read ${id}`, imageUrls: [], buttonRows: [] }) as never);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const onSaveDraft = vi.fn();
const open = (initial: CrossPromotionPlan | null = null) => renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={initial} mode={initial ? "edit" : "create"} channels={channels} networks={[]} loading={false} saving={false}
    onSubmit={vi.fn()} onSaveDraft={onSaveDraft} onClose={vi.fn()} onKind={vi.fn()} />
</QueryClientProvider>);
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const pass = () => act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
const row = (number: number) => within(screen.getByRole("region", { name: `Publication ${number}` }));
const openRow = (person: UserEvent, number: number) => person.click(row(number).getByRole("button", { name: /^(Add the post|The partner post)/ }));
const repeat = async (person: UserEvent) => person.click(await screen.findByRole("button", { name: /Repeat the last promotion/ }));

it("gives the post to the publication that asked for it, and says so while it waits", async () => {
  const person = user();
  open();
  await repeat(person);
  await person.click(screen.getByRole("button", { name: /Add one more post/ }));
  await openRow(person, 2);
  await person.click(row(2).getByRole("button", { name: "Get the post from the bot" }));
  await waitFor(() => expect(row(2).getByRole("button", { name: /^Add the post/ })).toHaveTextContent("waiting for the bot"));
  arrived = true;
  await pass();
  expect(row(2).getByRole("button", { name: /^The partner post/ })).toHaveTextContent("From the bot chat");
  expect(row(1).getByRole("button", { name: /^Add the post/ })).toHaveTextContent("no post yet");
});

it("asks for an answer: a post, or that it is added later", async () => {
  const person = user();
  open();
  await repeat(person);
  await person.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Add the post or choose “Add later”.");
  await openRow(person, 1);
  await person.click(screen.getByRole("radio", { name: /Add later/ }));
  await person.click(screen.getByRole("button", { name: "Next" }));
  expect(await screen.findByRole("button", { name: "Save as a draft" })).toBeVisible();
});

it("gives up the wait when its publication is removed", async () => {
  const person = user();
  open();
  await repeat(person);
  await person.click(screen.getByRole("button", { name: /Add one more post/ }));
  await openRow(person, 2);
  await person.click(row(2).getByRole("button", { name: "Get the post from the bot" }));
  await pass();
  await person.click(row(2).getByRole("button", { name: /^Publication 2/ }));
  await person.click(screen.getByRole("button", { name: "Remove: Publication 2" }));
  await waitFor(() => expect(cancelled).toHaveBeenCalledWith("wf"));
});

it("takes a promo instead of the own post still on its way", async () => {
  const person = user();
  open();
  await repeat(person);
  await person.click(screen.getByRole("button", { name: "Back" }));
  const choose = async () => person.click(await screen.findByRole("button", { name: /the post the partner publishes|waiting for your own post/ }));
  await choose();
  await person.click(screen.getByRole("button", { name: /Create a post/ }));
  await person.click(screen.getByRole("button", { name: "Get the post from the bot" }));
  await pass();
  await person.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getByRole("button", { name: /waiting for your own post from the bot/ })).toBeVisible();
  await choose();
  await person.click(await screen.findByRole("radio", { name: "Promo b" }));
  await waitFor(() => expect(cancelled).toHaveBeenCalledWith("wf"));
});

it("does not save the draft away from under the own post still on its way", async () => {
  const person = user();
  open();
  await repeat(person);
  await openRow(person, 1);
  await person.click(screen.getByRole("radio", { name: /Add later/ }));
  await person.click(screen.getByRole("button", { name: "Back" }));
  await person.click(await screen.findByRole("button", { name: /the post the partner publishes/ }));
  await person.click(screen.getByRole("button", { name: /Create a post/ }));
  await person.click(screen.getByRole("button", { name: "Get the post from the bot" }));
  await pass();
  await person.click(screen.getByRole("button", { name: "Done" }));
  await person.click(screen.getByRole("button", { name: "Next" }));
  await person.click(screen.getByRole("button", { name: "Next" }));
  await person.click(await screen.findByRole("button", { name: "Save as a draft" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Your own post has not come from the bot yet.");
  expect(onSaveDraft).not.toHaveBeenCalled();
});

it("a saved draft left for later still gets the post asked for before the window was closed", async () => {
  const post = emptyCrossPromotionPost();
  const formDraft = { iconId: null, title: "", publisherMode: "channels", publisherNetworkId: "", publisherIds: ["a"], partnerIds: [], partnerContact: "@partner_one", partnerTelegram: "@partner_one",
    targets: [], post, mainPublication: { id: "main", answer: { source: "later", laterChosen: true } }, additionalPublisherPosts: [], date: "2030-01-12", time: "10:00", publisherSettings: { formatIds: {}, times: {} }, partnerSettings: { formatIds: {}, times: {} },
    outboundMode: "PROMO", outboundPost: post, importedChannels: [] };
  const plan = { ...last, id: "draft", status: "DRAFT", partnerChannelIds: [], placementPostIds: [], targets: [], publicationPost: { formDraft } } as unknown as CrossPromotionPlan;
  const person = user(), first = open(plan);
  const toPost = async () => { await person.click(await screen.findByRole("button", { name: /Edit Publication 1/ })); await openRow(person, 1); };
  await toPost();
  expect(screen.getByRole("radio", { name: /Add later/ })).toBeChecked();
  await person.click(screen.getByRole("radio", { name: /From the bot/ }));
  await person.click(screen.getByRole("button", { name: "Get the post from the bot" }));
  await pass();
  first.unmount();
  open(plan);
  await toPost();
  expect(screen.getByRole("radio", { name: /From the bot/ })).toBeChecked();
  arrived = true;
  await pass();
  expect(row(1).getByRole("button", { name: /^The partner post/ })).toHaveTextContent("From the bot chat");
});
