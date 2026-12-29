import type { CrossPromotionPlan, TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PublicationCalendarEventEditor } from "./publication-calendar-event-editor";

const planList = vi.hoisted(() => ({ load: vi.fn() }));
const rescheduleJob = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { timezone: "Europe/Warsaw", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => false }));
vi.mock("@/lib/features/growth/cross-promotion-plans-api", () => ({
  crossPromotionPlanKeys: { list: (kind: string) => ["plans", kind], combined: ["plans", "combined"], detail: (id: string) => ["plans", "detail", id] },
  crossPromotionPlansApi: {
    list: planList.load,
    listAll: planList.load,
    get: async () => (await planList.load())[0],
    saveDraft: vi.fn(),
    updateCompleted: vi.fn(),
  },
}));
vi.mock("@/components/features/growth/ad-campaigns/use-cross-promotion-schedule-job", () => ({
  useCrossPromotionRescheduleJob: () => rescheduleJob,
  useCrossPromotionPublishNowJob: () => vi.fn(), useCrossPromotionPublishPublicationNowJob: () => vi.fn(),
  useCrossPromotionUpdatePublicationsJob: () => vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  authApi: { me: vi.fn().mockResolvedValue({ workspace: { timezone: "Europe/Warsaw" }, user: {} }) },
  telegramAdSalesApi: {
    searchAdvertisers: vi.fn().mockResolvedValue([]),
    listAdvertisers: vi.fn().mockResolvedValue({ items: [] }),
    listProductsByChannels: vi.fn().mockResolvedValue({}),
  },
  telegramChannelsApi: {
    select: vi.fn().mockResolvedValue([{ id: "channel-1", title: "My channel", adminLinks: [{}] }]),
  },
  telegramChannelNetworksApi: { list: vi.fn().mockResolvedValue([]), listOptions: vi.fn().mockResolvedValue([]) },
}));

const event = {
  id: "publication-1",
  kind: "VP",
  channelId: "channel-1",
  scheduledAt: "2030-01-01T10:00:00.000Z",
  title: "Exchange",
  slotId: "slot-1",
  crossPromotionPlanId: "vp-1",
} as TelegramPublicationPlanCalendarEvent;

const plan = {
  id: "vp-1",
  kind: "DIRECT_MUTUAL",
  status: "SCHEDULED",
  title: "Original",
  scheduledAt: "2030-01-01T10:00:00.000Z",
  publisherChannelIds: ["channel-1"],
  partnerChannelIds: [],
  targets: [],
  targetResults: [],
  publisherResults: [],
  baselineTargetCounters: [],
  baselinePublisherSubscribers: [],
  publicationPost: {
    title: "Original",
    text: "My post",
    imageUrls: [],
    buttonRows: [],
    formDraft: {
      title: "Original",
      publisherIds: ["channel-1"],
      partnerIds: [],
      partnerContact: "@old_partner",
      partnerTelegram: "@old_partner",
      targets: [],
      post: { title: "", text: "My post", imageUrls: [], buttonRows: [] },
      date: "2030-01-01",
      partnerDate: "2030-01-01",
      time: "10:00",
    },
  },
} as unknown as CrossPromotionPlan;

beforeEach(() => {
  localStorage.clear();
  planList.load.mockReset().mockResolvedValue([plan]);
  rescheduleJob.mockReset()
    .mockResolvedValueOnce({ saveReport: { failed: [{}], edited: [{}] } })
    .mockResolvedValue({ id: "job-1" });
});

it("keeps real calendar form edits and retries the same payload after a changed plan refetch", async () => {
  planList.load.mockReset()
    .mockResolvedValueOnce([plan])
    .mockResolvedValue([{ ...plan, title: "Server changed the plan" }]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  renderWithI18n(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <PublicationCalendarEventEditor event={event} onClose={onClose} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /Partner side/ }));
  const partner = await screen.findByLabelText("Telegram username");
  fireEvent.change(partner, { target: { value: "@retry_partner" } });

  await user.click(await screen.findByRole("button", { name: "Update" }));
  expect(await screen.findByText(/Telegram did not confirm/)).toBeVisible();
  expect(rescheduleJob).toHaveBeenCalledTimes(1);
  expect(planList.load).toHaveBeenCalledTimes(2);
  expect(partner).toHaveValue("@retry_partner");
  expect(screen.getByLabelText("Telegram username")).toHaveValue("@retry_partner");
  expect(onClose).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(rescheduleJob).toHaveBeenCalledTimes(2);
  expect(rescheduleJob.mock.calls[1]).toEqual(rescheduleJob.mock.calls[0]);
});
