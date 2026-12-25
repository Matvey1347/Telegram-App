import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { telegramChannelNetworksApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { PublicationCalendarEventEditor } from "./publication-calendar-event-editor";

vi.mock(
  "@/components/features/growth/ad-sales/ad-sales-sale-details-dialog",
  () => ({
    AdSalesSaleDetailsDialog: ({
      selectedSaleId,
    }: {
      selectedSaleId: string;
    }) => <div>Ad editor: {selectedSaleId}</div>,
  }),
);
vi.mock(
  "@/components/features/growth/ad-campaigns/cross-promotion-plan-modal",
  () => ({
    CrossPromotionPlanModal: ({
      initial,
      onSubmit,
      onReplaceAndPublishNow,
      onUpdatePublicationInTelegram,
    }: {
      initial: { id: string } | null;
      onSubmit: (payload: unknown) => Promise<unknown>;
      onReplaceAndPublishNow: (payload: unknown) => Promise<unknown>;
      onUpdatePublicationInTelegram: (id: string, payload: unknown) => Promise<unknown>;
    }) => (
      <div>
        VP editor: {initial?.id ?? "loading"}
        <button
          onClick={() =>
            onSubmit({ title: "Spring" }).catch((error: Error) =>
              submitOutcome(error.message),
            )
          }
        >
          Save VP
        </button>
        <button
          onClick={() =>
            onReplaceAndPublishNow({ title: "Spring" }).catch(() => undefined)
          }
        >
          Publish VP now
        </button>
        <button
          onClick={() =>
            onUpdatePublicationInTelegram("pub-1", { title: "Spring" }).catch(() => undefined)
          }
        >
          Update VP post
        </button>
      </div>
    ),
  }),
);
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  accountsApi: { list: vi.fn().mockResolvedValue([]) },
  currenciesApi: {
    getSettings: vi.fn().mockResolvedValue({}),
    listLatestRates: vi.fn().mockResolvedValue([]),
  },
  telegramAdSalesApi: {
    getSale: vi.fn().mockResolvedValue({ id: "sale-1", placements: [] }),
    listProductsByChannels: vi.fn().mockResolvedValue({}),
  },
  telegramChannelNetworksApi: {
    list: vi.fn().mockResolvedValue([]),
    listOptions: vi.fn().mockResolvedValue([]),
  },
  telegramChannelsApi: { select: vi.fn().mockResolvedValue([]) },
}));
const rescheduleJob = vi.hoisted(() => vi.fn());
const publishNowJob = vi.hoisted(() => vi.fn());
const updatePublicationsJob = vi.hoisted(() => vi.fn());
const submitOutcome = vi.hoisted(() => vi.fn());
vi.mock(
  "@/components/features/growth/ad-campaigns/use-cross-promotion-schedule-job",
  () => ({
    useCrossPromotionRescheduleJob: () => rescheduleJob,
    useCrossPromotionPublishNowJob: () => publishNowJob,
    useCrossPromotionUpdatePublicationsJob: () => updatePublicationsJob,
  }),
);
vi.mock("@/lib/features/growth/cross-promotion-plans-api", () => ({
  crossPromotionPlanKeys: { list: (kind: string) => ["plans", kind] },
  crossPromotionPlansApi: {
    list: vi.fn().mockResolvedValue([{ id: "vp-1" }]),
    saveDraft: vi.fn(),
    updateCompleted: vi.fn(),
    replacePublicationAndPublishNow: vi.fn(),
  },
}));

const onClose = vi.fn();

function renderEditor(event: TelegramPublicationPlanCalendarEvent) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <PublicationCalendarEventEditor event={event} onClose={onClose} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("PublicationCalendarEventEditor", () => {
  it("opens the existing ad-sale editor for an advertising calendar event", async () => {
    renderEditor({
      id: "placement-1",
      kind: "AD",
      channelId: "channel-1",
      scheduledAt: "2026-10-01T10:00:00.000Z",
      title: "Campaign",
      slotId: "slot-1",
      adSaleId: "sale-1",
    });

    expect(await screen.findByText("Ad editor: sale-1")).toBeTruthy();
    expect(telegramChannelNetworksApi.listOptions).not.toHaveBeenCalled();
  });

  it("opens the existing direct-exchange editor for a VP calendar event", async () => {
    renderEditor({
      id: "publication-1",
      kind: "VP",
      channelId: "channel-1",
      scheduledAt: "2026-10-01T10:00:00.000Z",
      title: "Exchange",
      slotId: "slot-1",
      crossPromotionPlanId: "vp-1",
    });

    expect(await screen.findByText("VP editor: vp-1")).toBeTruthy();
    await waitFor(() =>
      expect(telegramChannelNetworksApi.listOptions).toHaveBeenCalledTimes(1),
    );
    expect(telegramChannelNetworksApi.list).not.toHaveBeenCalled();
  });

  const vpEvent = {
    id: "publication-1",
    kind: "VP",
    channelId: "channel-1",
    scheduledAt: "2026-10-01T10:00:00.000Z",
    title: "Exchange",
    slotId: "slot-1",
    crossPromotionPlanId: "vp-1",
  } as TelegramPublicationPlanCalendarEvent;

  it("saves a VP of the calendar as a reschedule job and closes the editor", async () => {
    rescheduleJob.mockReset().mockResolvedValue({ id: "job-1" });
    onClose.mockClear();
    renderEditor(vpEvent);

    await userEvent.click(await screen.findByRole("button", { name: "Save VP" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(rescheduleJob).toHaveBeenCalledExactlyOnceWith("vp-1", {
      title: "Spring",
    });
  });

  it("keeps a calendar VP editor open after a partial save so the same changes can be retried", async () => {
    rescheduleJob.mockReset()
      .mockResolvedValueOnce({ saveReport: { failed: [{}], edited: [{}] } })
      .mockResolvedValue({ id: "job-1" });
    onClose.mockClear();
    renderEditor(vpEvent);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Save VP" }));
    await waitFor(() => expect(rescheduleJob).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("VP editor: vp-1")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save VP" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(rescheduleJob.mock.calls[1]).toEqual(rescheduleJob.mock.calls[0]);
  });

  it("publishes a VP of the calendar now as a publish-now job and closes the editor", async () => {
    publishNowJob.mockReset().mockResolvedValue({ id: "job-2" });
    onClose.mockClear();
    renderEditor(vpEvent);

    await userEvent.click(
      await screen.findByRole("button", { name: "Publish VP now" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(publishNowJob).toHaveBeenCalledExactlyOnceWith("vp-1", {
      title: "Spring",
    });
  });

  it("updates a partner post of the calendar as a job and closes the stale form", async () => {
    updatePublicationsJob.mockReset().mockResolvedValue({ id: "job-7" });
    renderEditor(vpEvent);
    const user = userEvent.setup();
    await screen.findByText("VP editor: vp-1");

    onClose.mockClear();

    await user.click(screen.getByRole("button", { name: "Update VP post" }));

    await waitFor(() =>
      expect(updatePublicationsJob).toHaveBeenCalledExactlyOnceWith("vp-1", ["pub-1"], { title: "Spring" }),
    );
    // The job has the new content; the open form still shows the old one.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("keeps the editor open and hands the refusal to the form when the job is refused", async () => {
    rescheduleJob.mockReset().mockRejectedValue(new Error("Telegram refused"));
    onClose.mockClear();
    submitOutcome.mockClear();
    renderEditor(vpEvent);

    await userEvent.click(await screen.findByRole("button", { name: "Save VP" }));

    await waitFor(() =>
      expect(submitOutcome).toHaveBeenCalledWith("Telegram refused"),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
