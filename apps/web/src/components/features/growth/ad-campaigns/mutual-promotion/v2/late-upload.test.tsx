import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { CrossPromotionPlan, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { authApi, promosApi, telegramAdSalesApi, telegramPublicationSchedulesApi, telegramSystemBotApi, type TelegramChannel } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrossPromotionPlanModal } from "../../cross-promotion-plan-modal";

const editor = vi.hoisted(() => ({ changes: [] as ((post: TelegramSystemBotPostDraft) => void)[] }));
vi.mock("@/components/features/telegram/telegram/telegram-post-draft-editor", () => ({
  TelegramPostDraftEditor: ({ onChange }: { onChange: (post: TelegramSystemBotPostDraft) => void }) => { editor.changes.push(onChange); return null; },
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
  editor.changes = [];
  vi.spyOn(performance, "now").mockImplementation(() => clock += 1000);
  vi.spyOn(authApi, "me").mockResolvedValue({ workspace: { timezone: "Europe/Warsaw" }, user: {} } as Awaited<ReturnType<typeof authApi.me>>);
  vi.spyOn(telegramSystemBotApi, "connection").mockResolvedValue({ connected: false } as Awaited<ReturnType<typeof telegramSystemBotApi.connection>>);
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [] } as never);
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue({});
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({});
  vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([last]);
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [], pagination: { hasNextPage: false, totalPages: 1 } } as never);
});
afterEach(() => { vi.restoreAllMocks(); });

it("keeps the days chosen while a picture was still uploading", async () => {
  const user = userEvent.setup();
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrossPromotionPlanModal open kind="DIRECT_MUTUAL" initial={null} mode="create" channels={channels} networks={[]} loading={false} saving={false}
      onSubmit={vi.fn()} onSaveDraft={vi.fn()} onClose={vi.fn()} onKind={vi.fn()} />
  </QueryClientProvider>);
  await user.click(await screen.findByRole("button", { name: /Repeat the last promotion/ }));
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  // The editor keeps the callback it had when the upload began.
  const uploaded = editor.changes.at(-1)!;
  await user.click(within(screen.getByRole("button", { name: "Today" }).parentElement!).getAllByRole("button")[2]);
  expect(screen.getByText("Goes out on these days: 2")).toBeVisible();
  act(() => uploaded({ title: "", text: "Uploaded", imageUrls: [], buttonRows: [] } as unknown as TelegramSystemBotPostDraft));
  expect(screen.getByText("Goes out on these days: 2")).toBeVisible();
});
