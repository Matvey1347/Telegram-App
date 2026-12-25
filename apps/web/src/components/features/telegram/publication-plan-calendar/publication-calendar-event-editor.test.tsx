import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { telegramChannelNetworksApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { PublicationCalendarEventEditor } from "./publication-calendar-event-editor";

const planList = vi.hoisted(() => ({ load: vi.fn() }));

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
      onReplacePublicationAndPublishNow,
      onUpdatePublicationInTelegram,
    }: {
      initial: { id: string; title?: string } | null;
      onSubmit: (payload: unknown) => Promise<unknown>;
      onReplaceAndPublishNow: (payload: unknown) => Promise<unknown>;
      onReplacePublicationAndPublishNow: (publicationId: string, payload: unknown) => Promise<unknown>;
      onUpdatePublicationInTelegram: (id: string, payload: unknown) => Promise<unknown>;
    }) => (
      <CalendarVpForm initial={initial} onSubmit={onSubmit} onReplaceAndPublishNow={onReplaceAndPublishNow} onReplacePublicationAndPublishNow={onReplacePublicationAndPublishNow} onUpdatePublicationInTelegram={onUpdatePublicationInTelegram}>
        VP editor: {initial?.id ?? "loading"}
      </CalendarVpForm>
    ),
  }),
);
function CalendarVpForm({ initial, onSubmit, onReplaceAndPublishNow, onReplacePublicationAndPublishNow, onUpdatePublicationInTelegram, children }: {
  initial: { id: string; title?: string } | null;
  onSubmit: (payload: unknown) => Promise<unknown>;
  onReplaceAndPublishNow: (payload: unknown) => Promise<unknown>;
  onReplacePublicationAndPublishNow: (publicationId: string, payload: unknown) => Promise<unknown>;
  onUpdatePublicationInTelegram: (id: string, payload: unknown) => Promise<unknown>;
  children: ReactNode;
}) {
  return <CalendarVpFormState key={initial?.title ?? "loading"} initial={initial} onSubmit={onSubmit}
    onReplaceAndPublishNow={onReplaceAndPublishNow} onReplacePublicationAndPublishNow={onReplacePublicationAndPublishNow} onUpdatePublicationInTelegram={onUpdatePublicationInTelegram}>{children}</CalendarVpFormState>;
}
function CalendarVpFormState({ initial, onSubmit, onReplaceAndPublishNow, onReplacePublicationAndPublishNow, onUpdatePublicationInTelegram, children }: {
  initial: { id: string; title?: string } | null;
  onSubmit: (payload: unknown) => Promise<unknown>;
  onReplaceAndPublishNow: (payload: unknown) => Promise<unknown>;
  onReplacePublicationAndPublishNow: (publicationId: string, payload: unknown) => Promise<unknown>;
  onUpdatePublicationInTelegram: (id: string, payload: unknown) => Promise<unknown>;
  children: ReactNode;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [partial, setPartial] = useState(false);
  return (
    <div>
      {children}
      <label>VP title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <button onClick={async () => {
        try {
          const result = await onSubmit({ title });
          setPartial(Boolean((result as { saveReport?: { failed?: unknown[] } })?.saveReport?.failed?.length));
        } catch (error) {
          submitOutcome(error instanceof Error ? error.message : "failed");
        }
      }}>Save VP</button>
      {partial ? <div role="alert">Partial save</div> : null}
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
        <button onClick={() => onReplacePublicationAndPublishNow("pub-1", { title: "Spring" }).catch(() => undefined)}>
          Replace VP post
        </button>
    </div>
  );
}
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
const replacePublication = vi.hoisted(() => vi.fn());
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
    list: planList.load,
    saveDraft: vi.fn(),
    updateCompleted: vi.fn(),
    replacePublicationAndPublishNow: replacePublication,
  },
}));

const onClose = vi.fn();

beforeEach(() => {
  planList.load.mockReset().mockResolvedValue([{ id: "vp-1", title: "Original", scheduledAt: "2030-01-01T10:00:00.000Z" }]);
});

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
    const user = userEvent.setup();
    await screen.findByText("VP editor: vp-1");
    const title = await screen.findByRole("textbox", { name: "VP title" });
    await waitFor(() => expect(title).toHaveValue("Original"));
    await user.clear(title);
    await user.type(title, "Spring");
    await user.click(screen.getByRole("button", { name: "Save VP" }));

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
    await screen.findByText("VP editor: vp-1");

    await user.click(await screen.findByRole("button", { name: "Save VP" }));
    await waitFor(() => expect(rescheduleJob).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("VP editor: vp-1")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save VP" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(rescheduleJob.mock.calls[1]).toEqual(rescheduleJob.mock.calls[0]);
  });

  it("keeps edited calendar form values when a partial save refreshes the plan", async () => {
    planList.load.mockReset()
      .mockResolvedValueOnce([{ id: "vp-1", title: "Original", scheduledAt: "2030-01-01T10:00:00.000Z" }])
      .mockResolvedValue([{ id: "vp-1", title: "Server refresh", scheduledAt: "2030-01-01T10:00:00.000Z" }]);
    rescheduleJob.mockReset()
      .mockResolvedValueOnce({ saveReport: { failed: [{}], edited: [{}] } })
      .mockResolvedValue({ id: "job-1" });
    onClose.mockClear();
    renderEditor(vpEvent);
    const user = userEvent.setup();
    await screen.findByText("VP editor: vp-1");
    const title = await screen.findByRole("textbox", { name: "VP title" });
    await waitFor(() => expect(title).toHaveValue("Original"));
    await user.clear(title);
    await user.type(title, "My retry title");

    await user.click(screen.getByRole("button", { name: "Save VP" }));
    await screen.findByRole("alert");
    expect(planList.load.mock.calls.length).toBeGreaterThan(1);
    expect(title).toHaveValue("My retry title");
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save VP" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(rescheduleJob.mock.calls[1]).toEqual(["vp-1", { title: "My retry title" }]);
  });

  it("reloads the calendar form after replacing a VP post", async () => {
    planList.load.mockReset()
      .mockResolvedValueOnce([{ id: "vp-1", title: "Original", scheduledAt: "2030-01-01T10:00:00.000Z" }])
      .mockResolvedValue([{ id: "vp-1", title: "Replaced on server", scheduledAt: "2030-01-01T10:00:00.000Z" }]);
    replacePublication.mockReset().mockResolvedValue({ id: "job-3" });
    onClose.mockClear();
    renderEditor(vpEvent);
    await screen.findByText("VP editor: vp-1");

    await userEvent.click(screen.getByRole("button", { name: "Replace VP post" }));

    await waitFor(() => expect(screen.getByRole("textbox", { name: "VP title" })).toHaveValue("Replaced on server"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("publishes a VP of the calendar now as a publish-now job and closes the editor", async () => {
    publishNowJob.mockReset().mockResolvedValue({ id: "job-2" });
    onClose.mockClear();
    renderEditor(vpEvent);
    await screen.findByText("VP editor: vp-1");
    const user = userEvent.setup();
    const title = await screen.findByRole("textbox", { name: "VP title" });
    await waitFor(() => expect(title).toHaveValue("Original"));
    await user.clear(title);
    await user.type(title, "Spring");

    await user.click(screen.getByRole("button", { name: "Publish VP now" }));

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
    await screen.findByText("VP editor: vp-1");

    await userEvent.click(await screen.findByRole("button", { name: "Save VP" }));

    await waitFor(() =>
      expect(submitOutcome).toHaveBeenCalledWith("Telegram refused"),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
