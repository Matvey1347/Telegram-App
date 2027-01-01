import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { CrossPromotionPlan, ScheduleCrossPromotionPlanPayload } from "@telegram-system/shared";
import { authApi, promosApi, telegramAdSalesApi, telegramPublicationSchedulesApi, telegramSystemBotApi, type TelegramChannel } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrossPromotionPlanModal } from "../../cross-promotion-plan-modal";

const design = vi.hoisted(() => ({ v2: true }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => design.v2 }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
const links = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...await original<object>(), getTelegramChannelInitialInviteLink: links.get, getAllTelegramChannelInviteLinks: links.get }));

const channels = ["a", "b", "c"].map((id) => ({ id, title: `Channel ${id}`, adminLinks: [{}] }) as unknown as TelegramChannel);

beforeEach(() => {
  localStorage.clear();
  design.v2 = true;
  // The window ignores a click that follows the change of the step at once.
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock += 1000);
  vi.spyOn(authApi, "me").mockResolvedValue({ workspace: { timezone: "Europe/Warsaw" }, user: {} } as never);
  vi.spyOn(telegramSystemBotApi, "connection").mockResolvedValue({ connected: false } as never);
  vi.spyOn(telegramAdSalesApi, "searchAdvertisers").mockResolvedValue([]);
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [] } as never);
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue({ a: [{ id: "a-124", name: "1/24", deleteAfterHours: 24 }, { id: "a-148", name: "1/48", deleteAfterHours: 48 }] } as never);
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({});
  vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([]);
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [{ id: "p-b", title: "Promo b", text: "Read b", status: "active" }], pagination: { hasNextPage: false, totalPages: 1 } } as never);
  vi.spyOn(promosApi, "get").mockResolvedValue({ id: "p-b", title: "p-b", text: "Read p-b", imageUrls: [], buttonRows: [] } as never);
  links.get.mockResolvedValue([{ id: "l-b", name: "Link b", url: "https://t.me/+b", telegramChannelId: "b", isDefaultForChannel: true }]);
});
afterEach(() => { vi.restoreAllMocks(); });

const target = { telegramChannelId: "b", promoId: "p-b", inviteLinkId: "l-b" };
const debt = (id: string, scheduledAt: string, product = "a-124") => ({
  id, side: "MINE", createdAt: "2026-12-30T10:00:00.000Z", targetChannelId: null,
  placements: [{ telegramChannelId: "a", telegramAdProductId: product, scheduledAt, deleteAt: null }],
});
const planWith = (over: object = {}) => ({
  id: "plan", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "VP", scheduledAt: "2030-01-11T11:00:00.000Z", publisherChannelIds: ["a"], partnerChannelIds: [],
  advertiser: { id: "crm", displayName: "Partner", telegramUsername: "@saved_partner" }, advertiserId: "crm", targets: [target], placementPostIds: [], targetResults: [], publisherResults: [], partnerResults: [],
  publicationPost: { title: "", text: "", imageUrls: [], buttonRows: [], partnerPostSource: "PROMO", publisherPublications: [], publisherPlacements: [],
    partnerPublications: [{ id: "partner-1", target, post: { title: "", text: "Read p-b", imageUrls: [], buttonRows: [] }, placements: [] }] },
  pendingPlacements: [debt("debt-1", "2030-01-11T11:00:00.000Z"), debt("debt-2", "2030-01-12T17:30:00.000Z", "a-148")],
  ...over,
}) as unknown as CrossPromotionPlan;

async function open(plan: CrossPromotionPlan, title: string | RegExp = "Review") {
  const spies = { onSubmit: vi.fn<(payload: ScheduleCrossPromotionPlanPayload) => Promise<unknown>>().mockResolvedValue({}), onSaveDraft: vi.fn(), onUpdateDetails: vi.fn().mockResolvedValue({}) };
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={plan} mode="edit" channels={channels} networks={[]} loading={false} saving={false} onClose={vi.fn()} {...spies} />
  </QueryClientProvider>);
  await screen.findAllByRole("heading", { name: title });
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((done) => setTimeout(done, 30)); });
  return spies;
}
async function fillFirst(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Step 3" }));
  await user.click(screen.getAllByRole("button", { name: /^Add the post for this placement/ })[0]);
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  await user.type(screen.getByPlaceholderText("Post text"), "Own text");
  await user.click(screen.getByRole("button", { name: "Step 4" }));
}

it.each(["DRAFT", "SCHEDULED"])("fills one deferred exit of a %s promotion and sends the other one instead of both old debts", async (status) => {
  const user = userEvent.setup(), { onSubmit, onUpdateDetails } = await open(planWith({ status }));
  expect(screen.getAllByText(/time is not reserved/)).toHaveLength(2);
  await fillFirst(user);
  await user.click(screen.getByRole("button", { name: status === "DRAFT" ? "Schedule" : "Save changes" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onUpdateDetails).not.toHaveBeenCalled();
  const payload = onSubmit.mock.calls[0][0];
  expect(payload.publicationPost.publisherPublications).toMatchObject([{ post: { text: "Own text" }, placements: [{ scheduledAt: "2030-01-11T11:00:00.000Z", telegramAdProductId: "a-124" }] }]);
  expect(payload.pendingPlacements).toMatchObject([{ clientId: "debt-2", side: "MINE", placements: [{ scheduledAt: "2030-01-12T17:30:00.000Z", telegramAdProductId: "a-148" }] }]);
  expect(payload.replacedPendingIds).toEqual(["debt-1", "debt-2"]);
});

it("starts a saved promotion again with every exit still deferred", async () => {
  const user = userEvent.setup(), { onSubmit, onSaveDraft } = await open(planWith());
  await user.click(screen.getByRole("button", { name: "Schedule" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSaveDraft).not.toHaveBeenCalled();
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ publicationPost: { publisherPublications: [] }, replacedPendingIds: ["debt-1", "debt-2"],
    pendingPlacements: [{ clientId: "debt-1" }, { clientId: "debt-2" }] });
});

it("saves the details of a planned promotion without touching its deferred exits", async () => {
  const user = userEvent.setup(), { onSubmit, onUpdateDetails } = await open(planWith({ status: "SCHEDULED" }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onUpdateDetails).toHaveBeenCalledOnce());
  expect(onSubmit).not.toHaveBeenCalled();
});

it("sends the person to the card once the promotion has started", async () => {
  const user = userEvent.setup(), { onSubmit, onUpdateDetails } = await open(planWith({ status: "ACTIVE", scheduledAt: "2026-12-30T11:00:00.000Z" }));
  await fillFirst(user);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((alert) => /on its card/.test(alert.textContent ?? ""))).toBe(true));
  expect(onSubmit).not.toHaveBeenCalled();
  expect(onUpdateDetails).not.toHaveBeenCalled();
});

it("says what is missing instead of saving a planned promotion as a form draft", async () => {
  const broken = { ...target, promoId: null };
  const user = userEvent.setup(), { onSubmit, onSaveDraft } = await open(planWith({ targets: [broken] }));
  await user.click(screen.getByRole("button", { name: "Schedule" }));
  await waitFor(() => expect(screen.getAllByRole("alert").some((alert) => /Missing/.test(alert.textContent ?? ""))).toBe(true));
  expect(onSaveDraft).not.toHaveBeenCalled();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("restores several channels of one deferred exit with their own times and formats", async () => {
  const wide = { ...debt("debt-1", "2030-01-11T11:00:00.000Z"), placements: [
    { telegramChannelId: "a", telegramAdProductId: "a-124", scheduledAt: "2030-01-11T11:00:00.000Z", deleteAt: null },
    { telegramChannelId: "c", telegramAdProductId: null, scheduledAt: "2030-01-13T08:15:00.000Z", deleteAt: null }] };
  const user = userEvent.setup(), { onSubmit } = await open(planWith({ publisherChannelIds: ["a", "c"], pendingPlacements: [wide] }));
  await user.click(screen.getByRole("button", { name: "Schedule" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0].pendingPlacements).toMatchObject([{ clientId: "debt-1", placements: [
    { telegramChannelId: "a", telegramAdProductId: "a-124", scheduledAt: "2030-01-11T11:00:00.000Z" },
    { telegramChannelId: "c", scheduledAt: "2030-01-13T08:15:00.000Z" }] }]);
});

it("leaves the deferred exits to the card in the classic window, which does not name them", async () => {
  design.v2 = false;
  await open(planWith({ status: "SCHEDULED" }), /./);
  expect(screen.queryAllByText(/Partner post 2|Publication 2/)).toHaveLength(0);
});
