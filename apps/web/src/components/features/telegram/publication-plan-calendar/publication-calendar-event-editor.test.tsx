import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@/components/ui/v2/dialog-test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { telegramChannelNetworksApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { PublicationCalendarEventEditor } from "./publication-calendar-event-editor";

const auth = vi.hoisted(() => ({ access: { isOwner: true, permissionKeys: [] as string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: auth.access } }) }));
const planList = vi.hoisted(() => ({ load: vi.fn(), get: vi.fn() }));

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
      kind,
      onSubmit,
      onReplaceAndPublishNow,
      onUpdatePublicationInTelegram,
      onUpdateDetails,
      onApplyPublicationEdits,
    }: {
      initial: { id: string } | null;
      kind: string;
      onSubmit: (payload: unknown) => Promise<unknown>;
      onReplaceAndPublishNow: (payload: unknown) => Promise<unknown>;
      onUpdatePublicationInTelegram: (id: string, payload: unknown) => Promise<unknown>;
      onUpdateDetails?: (details: {title:string}) => Promise<unknown>;
      onApplyPublicationEdits?: (ids: string[], payload: unknown) => Promise<unknown>;
    }) => (
      <div>
        VP editor: {initial?.id ?? "loading"}
        <span>Kind: {kind}</span>
        <button onClick={()=>void onUpdateDetails?.({title:"Changed"})}>Update details</button>
        <button onClick={()=>void onApplyPublicationEdits?.(["pub-1"], {title:"Changed",kind:"DIRECT_MUTUAL",publicationPost:{iconId:null},targets:[],advertiserId:null,partnerTelegramUsername:null})}>Apply post edits</button>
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
const updateDetails = vi.hoisted(() => vi.fn());
const submitOutcome = vi.hoisted(() => vi.fn());
vi.mock(
  "@/components/features/growth/ad-campaigns/use-cross-promotion-schedule-job",
  () => ({
    useCrossPromotionRescheduleJob: () => rescheduleJob,
    useCrossPromotionPublishNowJob: () => publishNowJob, useCrossPromotionPublishPublicationNowJob: () => vi.fn(),
    useCrossPromotionUpdatePublicationsJob: () => updatePublicationsJob,
  }),
);
vi.mock("@/lib/features/growth/cross-promotion-plans-api", () => ({
  crossPromotionPlanKeys: { list: (kind: string) => ["plans", kind], combined: ["plans", "combined"], detail: (id: string) => ["plans", "detail", id] },
  crossPromotionPlansApi: {
    list: planList.load,
    listAll: () => planList.load(),
    get: planList.get,
    saveDraft: vi.fn(),
    updateCompleted: vi.fn(),
    updateDetails,
  },
}));

const onClose = vi.fn();

beforeEach(() => {
  planList.load.mockReset().mockResolvedValue([]);
  planList.get.mockReset().mockResolvedValue({ id: "vp-1", kind: "DIRECT_MUTUAL", title: "Original", scheduledAt: "2030-01-01T10:00:00.000Z", publicationPost:{iconId:null},targets:[] });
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

  it("opens an own-channels promotion from the calendar with its original kind and saves details", async () => {
    planList.get.mockResolvedValue({ id: "vp-1", kind: "OWN_CHANNELS", title: "Original", scheduledAt: "2030-01-01T10:00:00.000Z", publicationPost:{iconId:null}, targets:[] });
    updateDetails.mockReset().mockResolvedValue({});
    rescheduleJob.mockReset();
    renderEditor(vpEvent);
    expect(await screen.findByText("VP editor: vp-1")).toBeVisible();
    expect(screen.getByText("Kind: OWN_CHANNELS")).toBeVisible();
    expect(planList.get).toHaveBeenCalledWith("vp-1");
    expect(planList.load).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", {name:"Update details"}));
    await waitFor(()=>expect(updateDetails).toHaveBeenCalledWith("vp-1",{title:"Changed"}));
    expect(rescheduleJob).not.toHaveBeenCalled();
  });

  it("shows a VP without the editor to a reader who may not change it", async () => {
    planList.get.mockResolvedValue({ id: "vp-1", kind: "OWN_CHANNELS", title: "Original", status: "SCHEDULED", scheduledAt: "2030-01-01T10:00:00.000Z",
      publisherResults: [], targetResults: [], publicationPost: { iconId: null, publisherPlacements: [] }, targets: [], placementPostIds: [] });
    auth.access = { isOwner: false, permissionKeys: ["advertising.view"] };
    try {
      renderEditor(vpEvent);
      expect(await screen.findByRole("heading", { name: /Original/ })).toBeVisible();
      expect(screen.queryByText(/VP editor/)).toBeNull();
      expect(screen.queryAllByRole("button")).toHaveLength(1);
    } finally { auth.access = { isOwner: true, permissionKeys: [] }; }
  });

  it("waits for the fresh plan when reopening instead of showing the cached version", async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise((done) => { resolve = done; });
    planList.get.mockResolvedValueOnce({id:"vp-1",kind:"DIRECT_MUTUAL"}).mockReturnValueOnce(pending);
    const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
    const view = (event: TelegramPublicationPlanCalendarEvent | null) => <QueryClientProvider client={client}>
      <ToastProvider><PublicationCalendarEventEditor event={event} onClose={onClose}/></ToastProvider>
    </QueryClientProvider>;
    const rendered=render(view(vpEvent));
    expect(await screen.findByText("Kind: DIRECT_MUTUAL")).toBeVisible();
    rendered.rerender(view(null));
    rendered.rerender(view(vpEvent));
    expect(screen.queryByText(/VP editor:/)).toBeNull();
    resolve({id:"vp-1",kind:"OWN_CHANNELS"});
    expect(await screen.findByText("Kind: OWN_CHANNELS")).toBeVisible();
  });

  it("shows an error when a cached plan was deleted before reopening", async () => {
    planList.get.mockResolvedValueOnce({id:"vp-1",kind:"DIRECT_MUTUAL"}).mockRejectedValueOnce(new Error("not found"));
    const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
    const view = (event: TelegramPublicationPlanCalendarEvent | null) => <QueryClientProvider client={client}>
      <ToastProvider><PublicationCalendarEventEditor event={event} onClose={onClose}/></ToastProvider>
    </QueryClientProvider>;
    const rendered=render(view(vpEvent));
    expect(await screen.findByText("Kind: DIRECT_MUTUAL")).toBeVisible();
    rendered.rerender(view(null));
    rendered.rerender(view(vpEvent));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the promotion");
    expect(screen.queryByText(/VP editor:/)).toBeNull();
  });

  it("does not create a promotion when its selected ID is no longer available", async () => {
    planList.get.mockResolvedValue(null);
    renderEditor(vpEvent);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the promotion");
    expect(screen.queryByText(/VP editor:/)).toBeNull();
  });

  it("does not offer a new promotion when loading the selected VP fails", async () => {
    planList.get.mockReset().mockRejectedValue(new Error("unavailable"));
    renderEditor(vpEvent);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the promotion");
    expect(screen.queryByText(/VP editor:/)).toBeNull();
    expect(screen.queryByRole("button",{name:"Save VP"})).toBeNull();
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

  it("updates the selected VP's details from the calendar without rescheduling", async () => {
    updateDetails.mockReset().mockResolvedValue({});
    rescheduleJob.mockReset();
    renderEditor(vpEvent);
    await screen.findByText("VP editor: vp-1");
    await userEvent.click(screen.getByRole("button",{name:"Update details"}));
    await waitFor(()=>expect(updateDetails).toHaveBeenCalledWith("vp-1",{title:"Changed"}));
    expect(rescheduleJob).not.toHaveBeenCalled();
  });

  it("updates existing VP posts from the calendar without rescheduling the plan", async () => {
    updateDetails.mockReset().mockResolvedValue({});
    updatePublicationsJob.mockReset().mockResolvedValue({});
    rescheduleJob.mockReset();
    renderEditor(vpEvent);
    await screen.findByText("VP editor: vp-1");
    await userEvent.click(screen.getByRole("button",{name:"Apply post edits"}));
    await waitFor(()=>expect(updatePublicationsJob).toHaveBeenCalledWith("vp-1",["pub-1"],expect.objectContaining({title:"Changed"})));
    expect(updateDetails).toHaveBeenCalled();
    expect(rescheduleJob).not.toHaveBeenCalled();
  });

});
